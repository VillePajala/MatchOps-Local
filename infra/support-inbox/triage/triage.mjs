#!/usr/bin/env node
// MatchOps support-mail triage: R2 -> parse -> (agent classifies + drafts) -> private issues.
//
// MUST run only in a PRIVATE repository: its output (issues) holds email
// content. The workflow template refuses to run in a public repo, and so does
// this script (assertPrivateRepo). How it fits together: ../README.md.
//
//   node triage.mjs fetch    list new index entries after the cursor, download
//                            the raw mail of recipients enabled for triage
//   node triage.mjs prepare  parse the mail, write one JSON file per message for
//                            the agent, emit the agent prompt + CLI args
//   (agent step: claude-code-action, Read-only, returns structured JSON)
//   node triage.mjs file     one daily issue + one issue per urgent item, then
//                            advance the cursor and write anonymised counts
//
// Never prints message content to stdout/stderr: counts and storage ids only.
//
// Env:
//   R2_ENDPOINT, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY   R2 S3 API (bucket-scoped token)
//   MAIL_BUCKET            default matchops-mail
//   TRIAGE_RECIPIENTS      comma list of envelope recipients the agent may see
//                          (default inbox-test@match-ops.com). Real addresses go
//                          here only after the privacy-policy text is live.
//   TRIAGE_MAX             max index entries per run (default 25)
//   TRIAGE_WORK            work dir (default .triage-work, inside the checkout)
//   TRIAGE_STYLE_GUIDE     Finnish style guide path (default ./suomen-kielen-opas.md)
//   TRIAGE_OUTPUT          the agent's structured output (file step)
//   TRIAGE_OWNER           GitHub login to assign issues to
//   GITHUB_REPOSITORY, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GITHUB_EVENT_PATH  (Actions)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = (k, d = '') => process.env[k] || d;

export const CATEGORIES = ['bug', 'question', 'feature_request', 'account_data_request', 'spam', 'other'];
const CATEGORY_LABEL = {
  bug: 'Bug report',
  question: 'Question',
  feature_request: 'Feature request',
  account_data_request: 'Account / data request (GDPR)',
  spam: 'Spam',
  other: 'Other',
};
const TEXT_MAX = 12000;

// ---------- pure helpers (unit-tested) ----------

export function parseRecipients(s) {
  return String(s || 'inbox-test@match-ops.com')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

export function isEnabledRecipient(entry, recipients) {
  return recipients.includes(String(entry?.envelopeTo || '').toLowerCase());
}

/** Strip HTML to readable text (fallback when a mail has no text part). */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The per-message file the agent reads. */
export function messageRecord(n, entry, parsed) {
  let text = parsed.text?.trim() || htmlToText(parsed.html);
  const truncated = text.length > TEXT_MAX;
  if (truncated) text = text.slice(0, TEXT_MAX);
  return {
    n,
    receivedAt: entry.receivedAt,
    to: entry.envelopeTo,
    from: parsed.from?.address
      ? { name: parsed.from.name || '', address: parsed.from.address }
      : { name: '', address: entry.envelopeFrom || '' },
    replyTo: (parsed.replyTo || []).map((a) => a.address).filter(Boolean),
    subject: parsed.subject || entry.subject || '',
    date: parsed.date || entry.date || null,
    messageId: parsed.messageId || entry.messageId || null,
    text,
    truncated,
    attachments: (parsed.attachments || []).map((a) => ({
      filename: a.filename || null,
      mimeType: a.mimeType || null,
      size: a.content?.byteLength ?? a.content?.length ?? null,
    })),
  };
}

/** Drop repeat deliveries of the same Message-ID (sender retries after a 4xx). */
export function dedupeByMessageId(records) {
  const seen = new Set();
  const out = [];
  let dropped = 0;
  for (const r of records) {
    const id = r.messageId;
    if (id && seen.has(id)) {
      dropped++;
      continue;
    }
    if (id) seen.add(id);
    out.push(r);
  }
  return { records: out, dropped };
}

export function outputSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['n', 'category', 'urgent', 'urgentReason', 'language', 'summary', 'suggestedAction', 'draftReply'],
          properties: {
            n: { type: 'integer' },
            category: { type: 'string', enum: CATEGORIES },
            urgent: { type: 'boolean' },
            urgentReason: { type: 'string' },
            language: { type: 'string' },
            summary: { type: 'string' },
            suggestedAction: { type: 'string' },
            draftReply: { type: 'string' },
          },
        },
      },
    },
  };
}

export function claudeArgs({ model = 'opus', maxTurns = 30 } = {}) {
  const json = JSON.stringify(outputSchema()).replace(/'/g, "'\\''");
  return [
    `--model ${model}`,
    `--max-turns ${maxTurns}`,
    '--allowedTools "Read,Glob"',
    '--disallowedTools "Bash,Write,Edit,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task,Grep"',
    `--json-schema '${json}'`,
  ].join(' ');
}

/**
 * Merge the agent's verdicts with the records. Code-side rules win over the
 * agent: an account/data request is always urgent (GDPR one-month clock), and a
 * message the agent skipped is listed as urgent "not classified" so nothing drops.
 */
export function mergeVerdicts(records, output) {
  const byN = new Map();
  for (const it of output?.items || []) {
    if (Number.isInteger(it?.n) && !byN.has(it.n)) byN.set(it.n, it);
  }
  return records.map((r) => {
    const v = byN.get(r.n);
    if (!v || !CATEGORIES.includes(v.category)) {
      return {
        record: r, category: 'other', urgent: true,
        urgentReason: 'Not classified by the agent: read it yourself.',
        language: '', summary: '', suggestedAction: '', draftReply: '', classified: false,
      };
    }
    const gdpr = v.category === 'account_data_request';
    return {
      record: r,
      category: v.category,
      urgent: Boolean(v.urgent) || gdpr,
      urgentReason: v.urgentReason || (gdpr ? 'Account or data request (GDPR: answer within one month).' : ''),
      language: v.language || '',
      summary: v.summary || '',
      suggestedAction: v.suggestedAction || '',
      draftReply: v.category === 'spam' ? '' : v.draftReply || '',
      classified: true,
    };
  });
}

/** One line; no @mentions, HTML comments/tags, or table/code breakers. */
export function inline(s, max = 400) {
  const t = String(s ?? '')
    .replace(/<!--|-->/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/@/g, '@\u200b')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/[`|]/g, "'")
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** A fenced block that the content cannot break out of. */
export function fenced(s) {
  const body = String(s ?? '').replace(/<!--|-->/g, '');
  let fence = '```';
  while (body.includes(fence)) fence += '`';
  return `${fence}text\n${body}\n${fence}`;
}

export function countsByCategory(merged) {
  const c = Object.fromEntries(CATEGORIES.map((k) => [k, 0]));
  for (const m of merged) c[m.category]++;
  return c;
}

export function itemMarkdown(m, i) {
  const r = m.record;
  const who = r.from.name ? `${inline(r.from.name, 80)} ‹${inline(r.from.address, 120)}›` : inline(r.from.address, 120);
  const lines = [
    `### ${i + 1}. ${m.urgent ? '🔴 URGENT · ' : ''}${CATEGORY_LABEL[m.category]}: ${inline(r.subject, 150) || '(no subject)'}`,
    '',
    `- **From:** ${who}${r.replyTo.length ? ` (reply-to: ${inline(r.replyTo.join(', '), 160)})` : ''}`,
    `- **To:** ${inline(r.to, 80)} · **Received:** ${inline(r.receivedAt, 40)}${m.language ? ` · **Language:** ${inline(m.language, 10)}` : ''}`,
  ];
  if (m.urgent) lines.push(`- **Why urgent:** ${inline(m.urgentReason)}`);
  if (m.summary) lines.push(`- **Summary:** ${inline(m.summary, 800)}`);
  if (m.suggestedAction) lines.push(`- **Suggested action:** ${inline(m.suggestedAction, 600)}`);
  if (r.attachments.length) {
    lines.push(`- **Attachments:** ${r.attachments.map((a) => inline(a.filename || a.mimeType || 'file', 80)).join(', ')} (open in Gmail; the agent did not see them)`);
  }
  if (r.truncated) lines.push('- **Note:** the message was long; the agent saw only the first part.');
  if (m.draftReply) {
    lines.push('', `<details><summary>Draft reply${m.language ? ` (${inline(m.language, 10)})` : ''}: edit, then send from Gmail</summary>`, '', fenced(m.draftReply), '', '</details>');
  }
  lines.push('', '<details><summary>Original message</summary>', '', fenced(r.text), '', '</details>');
  return lines.join('\n');
}

export function dailyIssue(merged, { date, skipped = 0, dropped = 0 }) {
  const urgent = merged.filter((m) => m.urgent).length;
  const title = `Support triage ${date}: ${merged.length} new${urgent ? `, ${urgent} urgent` : ''}`;
  const head = [
    `**${merged.length}** new message(s), **${urgent}** urgent. Replies are drafts only: nothing was sent.`,
    'Send each reply yourself from Gmail (edit first), then tick it below. Urgent items also have their own issue.',
  ];
  if (dropped) head.push(`${dropped} repeat delivery(ies) of the same message were skipped.`);
  if (skipped) head.push(`${skipped} message(s) to addresses not enabled for triage were not shown to the agent (they are in Gmail as usual).`);
  const checklist = merged.map((m, i) => `- [ ] ${i + 1}. ${m.urgent ? '🔴 ' : ''}${CATEGORY_LABEL[m.category]}: ${inline(m.record.subject, 100) || '(no subject)'}`);
  const body = [...head, '', ...checklist, '', '---', '', merged.map(itemMarkdown).join('\n\n---\n\n')].join('\n');
  return { title, body };
}

export function urgentIssue(m, { date, dailyTitle }) {
  return {
    title: `URGENT support (${date}): ${CATEGORY_LABEL[m.category]}: ${inline(m.record.subject, 80) || '(no subject)'}`,
    body: [`From the daily triage "${inline(dailyTitle, 120)}".`, '', itemMarkdown(m, 0)].join('\n'),
  };
}

export function buildPrompt({ base, files, styleGuide }) {
  return [
    base,
    '',
    '## This run',
    '',
    `Messages to triage (${files.length}), one JSON file each. Read every one:`,
    ...files.map((f) => `- ${f}`),
    '',
    styleGuide
      ? `Finnish style guide (read it before writing any Finnish reply): ${styleGuide}`
      : 'No Finnish style guide file was found; follow the Finnish rules above.',
  ].join('\n');
}

/** Refuse a public repository (the event payload says whether it is private). */
export function isPublicRepoEvent(event) {
  return Boolean(event?.repository) && event.repository.private !== true;
}

// ---------- I/O (Actions runner) ----------

function assertPrivateRepo() {
  const p = env('GITHUB_EVENT_PATH');
  if (!p || !fs.existsSync(p)) return; // local run
  if (isPublicRepoEvent(JSON.parse(fs.readFileSync(p, 'utf8')))) {
    console.error('Refusing to run: this repository is public. Support mail must stay private.');
    process.exit(2);
  }
}

function aws(args, { input, binary } = {}) {
  return execFileSync('aws', [...args, '--endpoint-url', env('R2_ENDPOINT')], {
    input,
    encoding: binary ? 'buffer' : 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, AWS_DEFAULT_REGION: 'auto', AWS_PAGER: '' },
    maxBuffer: 64 * 1024 * 1024,
  });
}

const bucket = () => env('MAIL_BUCKET', 'matchops-mail');
const work = () => path.resolve(env('TRIAGE_WORK', '.triage-work'));
const CURSOR_KEY = 'state/triage-cursor.json';

function getObject(key, binary = false) {
  try {
    return aws(['s3', 'cp', `s3://${bucket()}/${key}`, '-'], { binary });
  } catch (err) {
    const msg = String(err.stderr || '');
    if (msg.includes('404') || msg.includes('NoSuchKey') || msg.includes('Not Found')) return null;
    throw err;
  }
}

function putObject(key, text) {
  aws(['s3', 'cp', '-', `s3://${bucket()}/${key}`, '--content-type', 'application/json'], { input: text });
}

function setOutput(name, value) {
  const out = env('GITHUB_OUTPUT');
  if (!out) return;
  const delim = `EOF_${Math.random().toString(36).slice(2)}`;
  fs.appendFileSync(out, `${name}<<${delim}\n${value}\n${delim}\n`);
}

function summary(md) {
  const p = env('GITHUB_STEP_SUMMARY');
  if (p) fs.appendFileSync(p, `${md}\n`);
  console.log(md);
}

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki' }).format(new Date());
}

function cmdFetch() {
  assertPrivateRepo();
  const dir = work();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true, mode: 0o700 });
  const cursorRaw = getObject(CURSOR_KEY);
  const cursor = cursorRaw ? JSON.parse(cursorRaw).lastKey || '' : '';
  const max = Number(env('TRIAGE_MAX', '25')) || 25;
  const listArgs = ['s3api', 'list-objects-v2', '--bucket', bucket(), '--prefix', 'index/', '--max-keys', String(max), '--output', 'json'];
  if (cursor) listArgs.push('--start-after', cursor);
  const listed = JSON.parse(aws(listArgs) || '{}');
  const keys = (listed.Contents || []).map((o) => o.Key).sort();
  const recipients = parseRecipients(env('TRIAGE_RECIPIENTS'));
  const items = [];
  let skipped = 0;
  for (const key of keys) {
    const indexText = getObject(key);
    const entry = indexText ? JSON.parse(indexText) : null;
    if (!entry || !isEnabledRecipient(entry, recipients)) {
      skipped++;
      continue;
    }
    const raw = getObject(entry.raw, true);
    if (!raw) {
      skipped++;
      continue;
    }
    const n = items.length + 1;
    fs.writeFileSync(path.join(dir, 'raw', `${n}.eml`), raw, { mode: 0o600 });
    items.push({ n, key, entry });
  }
  const lastKey = keys.length ? keys[keys.length - 1] : cursor;
  fs.writeFileSync(path.join(dir, 'batch.json'), JSON.stringify({ cursor, lastKey, items, skipped }), { mode: 0o600 });
  setOutput('count', items.length);
  summary(`Fetched ${keys.length} new index entr(ies): ${items.length} for triage, ${skipped} skipped (recipient not enabled).${listed.IsTruncated ? ' More remain for the next run.' : ''}`);
}

async function cmdPrepare() {
  assertPrivateRepo();
  const dir = work();
  const batch = JSON.parse(fs.readFileSync(path.join(dir, 'batch.json'), 'utf8'));
  const { default: PostalMime } = await import('postal-mime');
  fs.mkdirSync(path.join(dir, 'messages'), { recursive: true, mode: 0o700 });
  const records = [];
  for (const it of batch.items) {
    const raw = fs.readFileSync(path.join(dir, 'raw', `${it.n}.eml`));
    records.push(messageRecord(it.n, it.entry, await PostalMime.parse(raw)));
  }
  const { records: unique, dropped } = dedupeByMessageId(records);
  const files = [];
  for (const r of unique) {
    const f = path.join(dir, 'messages', `${r.n}.json`);
    fs.writeFileSync(f, JSON.stringify(r, null, 2), { mode: 0o600 });
    files.push(f);
  }
  fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ records: unique, dropped }), { mode: 0o600 });
  const guide = path.resolve(env('TRIAGE_STYLE_GUIDE', path.join(HERE, 'suomen-kielen-opas.md')));
  const base = fs.readFileSync(path.join(HERE, 'prompt.md'), 'utf8');
  setOutput('count', unique.length);
  setOutput('prompt', buildPrompt({ base, files, styleGuide: fs.existsSync(guide) ? guide : null }));
  setOutput('args', claudeArgs({ model: env('TRIAGE_MODEL', 'opus'), maxTurns: Number(env('TRIAGE_MAX_TURNS', '30')) }));
  summary(`Prepared ${unique.length} message(s) for the agent (${dropped} repeat deliveries dropped).`);
}

function createIssue({ title, body, labels }) {
  const bodyFile = path.join(work(), `issue-${Math.random().toString(36).slice(2)}.md`);
  fs.writeFileSync(bodyFile, body, { mode: 0o600 });
  const args = ['issue', 'create', '--repo', env('GITHUB_REPOSITORY'), '--title', title, '--body-file', bodyFile];
  for (const l of labels) args.push('--label', l);
  if (env('TRIAGE_OWNER')) args.push('--assignee', env('TRIAGE_OWNER'));
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function advanceCursor(batch) {
  if (batch.lastKey && batch.lastKey !== batch.cursor) {
    putObject(CURSOR_KEY, JSON.stringify({ lastKey: batch.lastKey, updatedAt: new Date().toISOString() }));
  }
}

function cmdFile() {
  assertPrivateRepo();
  const dir = work();
  const batch = JSON.parse(fs.readFileSync(path.join(dir, 'batch.json'), 'utf8'));
  const date = today();
  if (!batch.items.length) {
    advanceCursor(batch);
    summary('No new messages for triage.');
    return;
  }
  const { records, dropped } = JSON.parse(fs.readFileSync(path.join(dir, 'records.json'), 'utf8'));
  const rawOut = env('TRIAGE_OUTPUT');
  if (!rawOut) {
    // The agent failed: keep the cursor, so the next run retries the same mail.
    console.error(`The agent returned no output for ${records.length} message(s); cursor kept, the next run retries.`);
    process.exit(1);
  }
  const merged = mergeVerdicts(records, JSON.parse(rawOut));
  const daily = dailyIssue(merged, { date, skipped: batch.skipped, dropped });
  const dailyUrl = createIssue({ title: daily.title, body: daily.body, labels: ['support-triage'] });
  let urgentFiled = 0;
  for (const m of merged.filter((x) => x.urgent)) {
    const u = urgentIssue(m, { date, dailyTitle: daily.title });
    createIssue({ title: u.title, body: `${u.body}\n\nDaily triage: ${dailyUrl}`, labels: ['support-triage', 'support-urgent'] });
    urgentFiled++;
  }
  advanceCursor(batch);
  const counts = countsByCategory(merged);
  // Anonymised counts only (no content), for the monthly metrics.
  putObject(`metrics/${date}-${env('GITHUB_RUN_ID', 'local')}.json`, JSON.stringify({ date, total: merged.length, urgent: urgentFiled, skipped: batch.skipped, dropped, counts }));
  summary(`Filed the daily triage issue (${merged.length} message(s)) and ${urgentFiled} urgent issue(s). Counts: ${JSON.stringify(counts)}`);
}

const cmd = process.argv[2];
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const run = { fetch: cmdFetch, prepare: cmdPrepare, file: cmdFile }[cmd];
  if (!run) {
    console.error('usage: triage.mjs fetch|prepare|file');
    process.exit(2);
  }
  Promise.resolve()
    .then(run)
    .catch((err) => {
      // aws/gh error messages can echo arguments (keys, titles): print the type only.
      console.error(`triage ${cmd} failed: ${err?.name || 'Error'}${err?.status != null ? ` (exit ${err.status})` : ''}`);
      process.exit(1);
    });
}
