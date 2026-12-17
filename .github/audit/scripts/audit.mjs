#!/usr/bin/env node
// Nightly audit helper: generic, no dependencies, no project knowledge.
// Everything project-specific comes from .github/audit/angles.yml (converted to
// JSON by the workflow) and the prompt files in .github/audit/prompts/.
//
//   node audit.mjs prepare   pick tonight's angle, collect known findings, build
//                            the finder prompt + CLI args   (-> $GITHUB_OUTPUT)
//   node audit.mjs verify    build the verifier prompt from the finder's output
//   node audit.mjs file      dedup the verified findings and file them:
//                            weekly digest, critical issues, daily report
//   node audit.mjs labels    create the labels the audit uses, if missing
//
// Inputs come from env (see the workflow). GitHub access is through `gh`, which
// reads GH_TOKEN. Pure helpers are exported for the unit test next to this file.

import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AUDIT_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');
// Marker stored after every finding line. A trailing " refuted" marks a
// candidate the verifier refuted: remembered so it is not re-raised.
const FP_RE = /<!-- audit-fp:([0-9a-f]{12})( refuted)? -->/g;

export const LABELS = {
  audit: { color: '5319e7', description: 'Found by the nightly audit agent' },
  digest: { color: 'c5def5', description: 'Weekly rolling digest of audit findings' },
  report: { color: 'bfdadc', description: 'Nightly audit run report' },
  critical: { color: 'b60205', description: 'Data loss or security: act now' },
  'audit-rejected': { color: 'e4e669', description: 'Audit finding judged not a real issue' },
  'audit-test': { color: 'ededed', description: 'Created by a test run of the audit workflow' },
};

// ---------------------------------------------------------------- pure helpers

/** Calendar parts of `date` in `timeZone`. */
export function localDate(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const y = Number(parts.year);
  const m = Number(parts.month);
  const d = Number(parts.day);
  const utc = Date.UTC(y, m - 1, d);
  const dayOfYear = Math.round((utc - Date.UTC(y, 0, 1)) / 86400000) + 1;
  // ISO 8601 week: the week with the year's first Thursday is week 1.
  const dow = (new Date(utc).getUTCDay() + 6) % 7; // Mon=0
  const thursday = new Date(utc + (3 - dow) * 86400000);
  const isoYear = thursday.getUTCFullYear();
  const isoWeek = Math.floor((thursday - Date.UTC(isoYear, 0, 1)) / (7 * 86400000)) + 1;
  // Days since 1970-01-01: continuous across year ends, so the rotation never
  // repeats or skips an angle at New Year (day-of-year % n would).
  const dayNumber = Math.round(utc / 86400000);
  return { iso: `${parts.year}-${parts.month}-${parts.day}`, dayOfYear, dayNumber, isoWeek, isoYear };
}

/** Deterministic rotation: angles[dayNumber % n], unless an id is forced. */
export function pickAngle(angles, dayNumber, forcedId) {
  if (!angles?.length) throw new Error('angles.yml has no angles');
  if (forcedId) {
    const a = angles.find((x) => x.id === forcedId);
    if (!a) throw new Error(`Unknown angle "${forcedId}". Known: ${angles.map((x) => x.id).join(', ')}`);
    return a;
  }
  return angles[dayNumber % angles.length];
}

const normTitle = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Stable id of a finding: angle + file + normalised title. */
export function fingerprint(angle, file, title) {
  return createHash('sha256').update(`${angle}|${file}|${normTitle(title)}`).digest('hex').slice(0, 12);
}

/**
 * One line of text, safe inside an issue body: no HTML comments, no newlines,
 * and no live @mentions (agent text must never ping anyone).
 */
export const oneLine = (s, max = 300) =>
  String(s ?? '')
    .replace(/<!--|-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/@(?=[A-Za-z0-9])/g, '@\u200b')
    .replace(/`/g, "'")
    .replace(/#(?=\d)/g, '#\u200b') // no cross-reference to an unrelated issue
    .replace(/\]\(/g, '] (') // no markdown links
    .trim()
    .slice(0, max);

/**
 * Every finding the audit has filed before, from issue bodies. A finding is
 * rejected when its issue carries `audit-rejected` or the owner wrote
 * "rejected" on its line.
 */
export function extractKnown(issues) {
  const byFp = new Map();
  for (const issue of issues) {
    const labels = (issue.labels ?? []).map((l) => l.name ?? l);
    const issueRejected = labels.includes('audit-rejected');
    for (const line of String(issue.body ?? '').split('\n')) {
      for (const m of line.matchAll(FP_RE)) {
        const fp = m[1];
        const refuted = Boolean(m[2]);
        const text = oneLine(line.replace(FP_RE, '').replace(/^\s*[-*]\s*\[[ xX]\]\s*/, '- '), 240);
        // The owner's mark goes after the marker ("... <!-- audit-fp:x --> rejected: why"),
        // so a finding whose own title contains the word is not misread.
        const afterMarker = line.slice(line.lastIndexOf('-->') + 3);
        const rejected = issueRejected || /\brejected\b/i.test(afterMarker);
        const prev = byFp.get(fp);
        byFp.set(fp, {
          fp,
          text: prev?.text ?? text,
          issue: prev?.issue ?? issue.number,
          state: prev?.state ?? String(issue.state).toLowerCase(),
          rejected: Boolean(prev?.rejected || rejected),
          refuted: Boolean(prev?.refuted || refuted),
        });
      }
    }
  }
  return [...byFp.values()];
}

const CHECKED_RE = /<!-- audit-checked:([a-z0-9-]+):(\d{4}-\d{2}-\d{2}) -->/;

/** The "what was checked" line, with a marker so later nights can read it back. */
export function checkedLine(angleId, dateIso, checked) {
  return `**What was checked:** ${oneLine(checked, 1500) || 'n/a'} <!-- audit-checked:${angleId}:${dateIso} -->`;
}

/** What earlier nights of this angle checked (reports and digests), newest first. */
export function previousCoverage(issues, angleId, limit = 8) {
  const byDate = new Map();
  for (const issue of issues) {
    for (const line of String(issue.body ?? '').split('\n')) {
      const m = line.match(CHECKED_RE);
      if (!m || m[1] !== angleId) continue;
      const checked = oneLine(line.replace(CHECKED_RE, '').replace(/^.*?\*\*What was checked:\*\*/, ''), 600);
      if (checked && checked !== 'n/a') byDate.set(m[2], checked);
    }
  }
  return [...byDate].map(([date, checked]) => ({ date, checked }))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

/**
 * Known findings for the prompts: owner-rejected ones first (newest up to
 * 60 %), then the newest others. Bounded, so the prompt stays well under the
 * size an action input (an env var) can carry.
 */
export function knownListMarkdown(known, limit = 200) {
  if (!known.length) return '_(none yet)_';
  const rejected = known.filter((k) => k.rejected).slice(-Math.floor(limit * 0.6));
  const rest = known.filter((k) => !k.rejected);
  const keep = [...rejected, ...rest.slice(-Math.max(0, limit - rejected.length))];
  return keep
    .map((k) => `- \`${k.fp}\`${k.rejected ? ' **REJECTED by owner**' : k.refuted ? ' **refuted earlier**' : ''} (#${k.issue}) ${k.text.replace(/^- /, '')}`)
    .join('\n');
}

export function finderSchema(max) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['checked', 'findings'],
    properties: {
      checked: { type: 'string', description: 'Which files and flows were examined' },
      findings: {
        type: 'array',
        maxItems: max,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'file', 'line', 'scenario', 'evidence', 'severity', 'lane'],
          properties: {
            title: { type: 'string', description: 'One short plain sentence naming the bug' },
            file: { type: 'string', description: 'Repo-relative path' },
            line: { type: 'integer' },
            scenario: { type: 'string', description: 'What the user does and what goes wrong' },
            evidence: { type: 'string', description: 'The code that causes it, quoted with file:line' },
            severity: { type: 'string', enum: ['critical', 'normal'] },
            lane: { type: 'string', enum: ['tweak', 'fix', 'feature'] },
            suggested_fix: { type: 'string' },
          },
        },
      },
    },
  };
}

export function verifierSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['verdicts'],
    properties: {
      verdicts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['index', 'verdict', 'reason'],
          properties: {
            index: { type: 'integer' },
            verdict: { type: 'string', enum: ['confirmed', 'refuted', 'duplicate'] },
            reason: { type: 'string' },
            proof: { type: 'string', description: 'Code-path trace; required when confirmed' },
            duplicate_of: { type: 'string', description: 'Fingerprint of the known finding' },
            severity: { type: 'string', enum: ['critical', 'normal'] },
          },
        },
      },
    },
  };
}

/** CLI args for one agent. The schema has no single quotes, so '...' quoting is safe. */
export function claudeArgs(agentCfg, schema) {
  const json = JSON.stringify(schema);
  if (json.includes("'")) throw new Error('schema must not contain single quotes');
  return [
    `--model ${agentCfg.model}`,
    `--max-turns ${agentCfg.max_turns}`,
    '--allowedTools "Read,Grep,Glob"',
    '--disallowedTools "Bash,Write,Edit,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task"',
    `--json-schema '${json}'`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Combine finder candidates and verifier verdicts, then drop anything already
 * filed. Returns survivors (with fp) and counts for the report.
 */
export function triage({ angle, candidates, verdicts, knownFps, max }) {
  const byIndex = new Map((verdicts ?? []).map((v) => [v.index, v]));
  const counts = { candidates: candidates.length, confirmed: 0, refuted: 0, duplicate: 0, unverified: 0, overCap: 0 };
  const survivors = [];
  const refuted = [];
  const duplicates = [];
  const seen = new Set(knownFps);
  candidates.forEach((c, index) => {
    const v = byIndex.get(index);
    const fp = fingerprint(angle, c.file, c.title);
    if (seen.has(fp)) {
      // Already filed, refuted or rejected before: never re-listed, whatever the verdict.
      counts.duplicate += 1;
      duplicates.push({ ...c, fp, duplicateOf: fp });
      return;
    }
    if (!v) {
      counts.unverified += 1;
      return;
    }
    if (v.verdict === 'refuted' || (v.verdict === 'confirmed' && !String(v.proof ?? '').trim())) {
      counts.refuted += 1;
      refuted.push({ ...c, fp, reason: v.reason });
      return;
    }
    if (v.verdict === 'duplicate') {
      counts.duplicate += 1;
      duplicates.push({ ...c, fp, duplicateOf: oneLine(v.duplicate_of, 40) || '?' });
      return;
    }
    if (survivors.length >= max) {
      counts.overCap += 1;
      return;
    }
    seen.add(fp);
    counts.confirmed += 1;
    const severity = c.severity === 'critical' && v.severity !== 'normal' ? 'critical' : 'normal';
    survivors.push({ ...c, severity, fp, proof: v.proof, reason: v.reason });
  });
  return { survivors, refuted, duplicates, counts };
}

export function findingLine(f, { critIssue } = {}) {
  const sev = f.severity === 'critical' ? '🔴 **critical**' : '**normal**';
  const crit = critIssue ? ` → #${critIssue}` : '';
  return `- [ ] ${sev} · ${oneLine(f.title, 200)} — \`${oneLine(f.file, 200)}:${f.line}\` · lane: ${f.lane}${crit} <!-- audit-fp:${f.fp} -->`;
}

/** A refuted candidate: kept with a " refuted" marker so it is not raised again. */
export function refutedLine(f) {
  return `- ${oneLine(f.title, 200)} — \`${oneLine(f.file, 200)}:${f.line}\`: ${oneLine(f.reason, 700)} <!-- audit-fp:${f.fp} refuted -->`;
}

export function findingDetails(f) {
  return [
    `  - **Scenario:** ${oneLine(f.scenario, 800)}`,
    `  - **Proof (verifier):** ${oneLine(f.proof, 1200)}`,
    f.suggested_fix ? `  - **Suggested fix:** ${oneLine(f.suggested_fix, 600)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const DIGEST_ITEM_RE = /^- \[[ xX]\] .*<!-- audit-fp:[0-9a-f]{12} -->/;

/**
 * Append tonight's survivors to a digest body. Up to `max` checklist items in
 * total; the rest go into a collapsed block, still with their markers, so an
 * overflowing finding is remembered and never re-filed.
 */
export function appendToDigest({ body, dayIso, angleTitle, checked = '', survivors, refuted = [], critIssues = {}, max }) {
  const current = body.split('\n').filter((l) => DIGEST_ITEM_RE.test(l)).length;
  const room = Math.max(0, max - current);
  const add = survivors.slice(0, room);
  const overflow = survivors.slice(room);
  if (!survivors.length && !refuted.length && !checked) return { body, added: 0, overflow: 0 };
  const lines = [`\n### ${dayIso} · ${angleTitle}${survivors.length ? '' : ' · 0 findings'}`];
  if (checked) lines.push(checked, '');
  for (const f of add) lines.push(findingLine(f, { critIssue: critIssues[f.fp] }), findingDetails(f));
  if (overflow.length) {
    lines.push(
      '',
      `<details><summary>${overflow.length} more (the digest is full at ${max} items)</summary>`,
      '',
      ...overflow.map((f) => `${findingLine(f, { critIssue: critIssues[f.fp] }).replace(/^- \[ \] /, '- ')}`),
      '',
      '</details>',
    );
  }
  if (refuted.length) {
    lines.push('', `<details><summary>${refuted.length} refuted by the verifier</summary>`, '', ...refuted.map(refutedLine), '', '</details>');
  }
  return { body: `${body.trimEnd()}\n${lines.join('\n')}\n`, added: add.length, overflow: overflow.length };
}

/** Parse the execution file the action writes: the last `result` message. */
export function runStats(path) {
  try {
    if (!path || !existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, 'utf8'));
    const msgs = Array.isArray(data) ? data : [data];
    const r = [...msgs].reverse().find((m) => m?.type === 'result');
    if (!r) return null;
    const u = r.usage ?? {};
    return {
      minutes: typeof r.duration_ms === 'number' ? r.duration_ms / 60000 : null,
      turns: r.num_turns ?? null,
      tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      tokensOut: u.output_tokens ?? 0,
      subtype: r.subtype ?? null,
    };
  } catch {
    return null;
  }
}

// Usage, not money: the action authenticates with the owner's Claude
// subscription (OAuth token), so a run spends a share of its usage limits.
const fmtStats = (name, s) =>
  s
    ? `${name}: ${s.minutes != null ? `${s.minutes.toFixed(1)} min` : '? min'}, ${s.turns ?? '?'} turns, ${s.tokensIn.toLocaleString('en')} in / ${s.tokensOut.toLocaleString('en')} out tokens${s.subtype && s.subtype !== 'success' ? ` (${s.subtype})` : ''}`
    : `${name}: did not run or no stats`;

// ------------------------------------------------------------------- io helpers

const env = (k, d = '') => process.env[k] ?? d;
const isTest = () => env('AUDIT_TEST') === 'true';

function gh(args, input) {
  // Large maxBuffer: the dedup query returns every audit issue body, which
  // passes the 1 MiB default after some months of daily reports.
  return execFileSync('gh', args, {
    encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 512 * 1024 * 1024,
  }).trim();
}

/** Read-only gh call with retries (safe to repeat, unlike a create). */
function ghRead(args) {
  for (let i = 1; ; i += 1) {
    try {
      return gh(args);
    } catch (e) {
      if (i >= 3) throw e;
      console.warn(`::warning::gh ${args[0]} ${args[1]} failed (attempt ${i}), retrying`);
      execFileSync('sleep', [String(5 * i)]);
    }
  }
}

function loadConfig() {
  const cfg = JSON.parse(readFileSync(env('AUDIT_CONFIG_JSON'), 'utf8'));
  const st = cfg.settings ?? {};
  cfg.settings = {
    report: 'daily', max_findings: 5, digest_max_items: 15, timezone: 'UTC',
    ...st,
    finder: { model: 'sonnet', max_turns: 60, ...st.finder },
    verifier: { model: 'opus', max_turns: 40, ...st.verifier },
  };
  if (!['daily', 'weekly'].includes(cfg.settings.report)) throw new Error('settings.report must be daily or weekly');
  return cfg;
}

function today(cfg) {
  const forced = env('AUDIT_DATE'); // YYYY-MM-DD, for tests only
  return localDate(forced ? new Date(`${forced}T12:00:00Z`) : new Date(), cfg.settings.timezone);
}

function setOutput(name, value) {
  const out = env('GITHUB_OUTPUT');
  const s = String(value);
  if (!out) return console.log(`[output] ${name}=${s.slice(0, 200)}`);
  const delim = `EOF_${randomBytes(8).toString('hex')}`;
  appendFileSync(out, `${name}<<${delim}\n${s}\n${delim}\n`);
}

function summary(md) {
  const f = env('GITHUB_STEP_SUMMARY');
  if (f) appendFileSync(f, `${md}\n`);
  else console.log(md);
}

function listAuditIssues() {
  // High limit: gh paginates. Old fingerprints (and owner rejections) must not age out.
  const json = ghRead(['issue', 'list', '--label', 'audit', '--state', 'all', '--limit', '5000',
    '--json', 'number,title,body,state,labels']);
  const issues = JSON.parse(json || '[]');
  // Test-run issues never count as "already filed" for real runs.
  return isTest() ? issues : issues.filter((i) => !i.labels.some((l) => l.name === 'audit-test'));
}

const readPrompt = (name) => readFileSync(join(AUDIT_DIR, 'prompts', name), 'utf8');
const runUrl = () =>
  env('GITHUB_RUN_ID') ? `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${env('GITHUB_RUN_ID')}` : '(local)';

// --------------------------------------------------------------------- commands

function cmdLabels() {
  const existing = new Set(JSON.parse(gh(['label', 'list', '--limit', '500', '--json', 'name'])).map((l) => l.name));
  for (const [name, { color, description }] of Object.entries(LABELS)) {
    if (existing.has(name)) continue;
    try {
      gh(['label', 'create', name, '--color', color, '--description', description]);
      console.log(`created label ${name}`);
    } catch {
      console.warn(`::warning::could not create label ${name} (it may exist already)`);
    }
  }
}

function cmdPrepare() {
  const cfg = loadConfig();
  const day = today(cfg);
  const angle = pickAngle(cfg.angles, day.dayNumber, env('AUDIT_ANGLE').trim());
  const issues = listAuditIssues();
  const known = extractKnown(issues);
  const covered = previousCoverage(issues, angle.id);
  const outDir = env('AUDIT_OUT');
  writeFileSync(join(outDir, 'known.json'), JSON.stringify(known));
  writeFileSync(join(outDir, 'angle.json'), JSON.stringify({ ...angle, date: day }));

  const prompt = [
    readPrompt('_finder.md').replaceAll('{{MAX_FINDINGS}}', String(cfg.settings.max_findings)),
    `\n---\n\n**Tonight's angle:** \`${angle.id}\` (${angle.title})\n`,
    readPrompt(angle.prompt),
    '\n---\n\n## Already covered on earlier nights (choose a different area tonight)\n',
    covered.length ? covered.map((c) => `- ${c.date}: ${c.checked}`).join('\n') : '_(first run of this angle)_',
    '\n---\n\n## Known findings (do not re-raise)\n',
    knownListMarkdown(known),
  ].join('\n');

  setOutput('angle', angle.id);
  setOutput('angle_title', angle.title);
  setOutput('date', day.iso);
  setOutput('finder_prompt', prompt);
  setOutput('finder_args', claudeArgs(cfg.settings.finder, finderSchema(cfg.settings.max_findings)));
  setOutput('verifier_args', claudeArgs(cfg.settings.verifier, verifierSchema()));
  summary(`### Nightly audit: \`${angle.id}\` (${day.iso}, day ${day.dayNumber}, week ${day.isoWeek})\n${known.length} known findings loaded.`);
}

function parseFinder() {
  try {
    const o = JSON.parse(env('FINDER_OUTPUT') || 'null');
    if (o && Array.isArray(o.findings)) return o;
  } catch { /* fall through */ }
  return null;
}

function cmdVerify() {
  const finder = parseFinder();
  const n = finder?.findings.length ?? 0;
  setOutput('candidates', n);
  if (!n) return;
  const known = JSON.parse(readFileSync(join(env('AUDIT_OUT'), 'known.json'), 'utf8'));
  const list = finder.findings
    .map((f, i) => `### Candidate ${i}\n\`\`\`json\n${JSON.stringify(f, null, 2)}\n\`\`\``)
    .join('\n\n');
  setOutput('verifier_prompt', [
    readPrompt('_verifier.md'),
    `\n---\n\n## Candidates (${n})\n`,
    list,
    '\n---\n\n## Known findings\n',
    knownListMarkdown(known),
  ].join('\n'));
}

function createIssue({ title, body, labels, assignee }) {
  const args = ['issue', 'create', '--title', title, '--body-file', '-'];
  for (const l of isTest() ? [...labels, 'audit-test'] : labels) args.push('--label', l);
  const number = Number(gh(args, body).split('/').pop());
  // Assign separately: a failed assignment (API hiccup, or an org owner that
  // cannot be assigned) must neither lose the issue nor create it twice.
  // Assignment is what makes GitHub notify the owner.
  if (assignee) {
    for (let i = 0; i < 2; i += 1) {
      try {
        gh(['issue', 'edit', String(number), '--add-assignee', assignee]);
        break;
      } catch {
        if (i === 1) console.warn(`::warning::could not assign #${number} to ${assignee}`);
      }
    }
  }
  return number;
}

function upsertDigest({ cfg, day, angle, checked, survivors, refuted, critIssues }) {
  const title = `Audit digest – week ${String(day.isoWeek).padStart(2, '0')} (${day.isoYear})${isTest() ? ' [test]' : ''}`;
  // All states: if the owner closed this week's digest early, reopen it
  // rather than starting a second digest for the same week.
  const all = JSON.parse(gh(['issue', 'list', '--label', 'digest', '--state', 'all', '--limit', '300',
    '--json', 'number,title,body,state']));
  let issue = all.find((i) => i.title === title);
  if (issue && String(issue.state).toLowerCase() === 'closed') {
    gh(['issue', 'reopen', String(issue.number)]);
  }
  const header = [
    `Findings from the nightly audit for ISO week ${day.isoWeek}. Report-only: nothing here was changed automatically.`,
    '',
    '- Tick an item when it is fixed or turned into its own issue.',
    '- To **reject** an item, edit this issue and write `rejected` (and a short reason) at the very end of its line. It will not be filed again, and the finder is told not to raise it.',
    '- See `.github/audit/README.md`.',
    '',
  ].join('\n');
  const r = appendToDigest({
    body: issue?.body ?? header,
    dayIso: day.iso,
    angleTitle: angle.title,
    checked: checked ? checkedLine(angle.id, day.iso, checked) : '',
    survivors,
    refuted,
    critIssues,
    max: cfg.settings.digest_max_items,
  });
  const newBody = r.body;
  if (issue) {
    gh(['issue', 'edit', String(issue.number), '--body-file', '-'], newBody);
  } else {
    const assignee = cfg.settings.report === 'weekly' ? env('GITHUB_REPOSITORY_OWNER') || undefined : undefined;
    issue = { number: createIssue({ title, body: newBody, labels: ['audit', 'digest'], assignee }) };
  }
  return { number: issue.number, added: r.added, skipped: r.overflow };
}

function cmdFile() {
  const cfg = loadConfig();
  const outDir = env('AUDIT_OUT');
  const angle = JSON.parse(readFileSync(join(outDir, 'angle.json'), 'utf8'));
  const day = angle.date;
  const known = JSON.parse(readFileSync(join(outDir, 'known.json'), 'utf8'));
  const finder = parseFinder();
  let verifier = null;
  try { verifier = JSON.parse(env('VERIFIER_OUTPUT') || 'null'); } catch { /* none */ }
  const candidates = finder?.findings ?? [];
  const verifierRan = Array.isArray(verifier?.verdicts);

  const { survivors, refuted, duplicates, counts } = triage({
    angle: angle.id,
    candidates,
    verdicts: verifierRan ? verifier.verdicts : [],
    knownFps: known.map((k) => k.fp),
    max: cfg.settings.max_findings,
  });

  const owner = env('GITHUB_REPOSITORY_OWNER') || undefined;
  const critIssues = {};
  // Every write is isolated: one failing gh call must never cost the report,
  // which is the only signal that the run happened.
  const errors = [];
  const attempt = (what, fn, fallback) => {
    try {
      return fn();
    } catch (e) {
      errors.push(`${what}: ${oneLine(e.message, 300)}`);
      console.error(`::error::${what} failed: ${e.message}`);
      return fallback;
    }
  };
  for (const f of survivors.filter((x) => x.severity === 'critical')) {
    const n = attempt(`critical issue for ${f.fp}`, () => createIssue({
      title: `Audit (critical): ${oneLine(f.title, 120)}`,
      labels: ['audit', 'critical'],
      assignee: owner,
      body: [
        `The nightly audit (angle \`${angle.id}\`, ${day.iso}) found a finding it rates **critical** (data loss or security). A second agent tried to refute it and could not.`,
        '',
        findingLine(f),
        findingDetails(f),
        '',
        `**Evidence (finder):** ${oneLine(f.evidence, 1500)}`,
        '',
        'If this is not a real problem, close the issue with the label `audit-rejected`; it will not be filed again.',
        '',
        `Run: ${runUrl()}`,
      ].join('\n'),
    }), null);
    if (n) critIssues[f.fp] = n;
  }

  // In daily mode the report remembers refuted candidates; in weekly mode the
  // digest has to, since there is no report issue.
  const weekly = cfg.settings.report === 'weekly';
  const noDigest = { number: null, added: 0, skipped: 0 };
  // Weekly mode: the digest gets a section every night (coverage + refuted),
  // because there is no report issue to remember them.
  const digest = survivors.length || weekly
    ? attempt('weekly digest', () => upsertDigest({
      cfg, day, angle, survivors, critIssues,
      refuted: weekly ? refuted : [],
      checked: weekly ? finder?.checked : '',
    }), noDigest)
    : noDigest;

  const stats = [fmtStats('Finder', runStats(env('FINDER_EXEC'))), fmtStats('Verifier', runStats(env('VERIFIER_EXEC')))];
  const total = [runStats(env('FINDER_EXEC')), runStats(env('VERIFIER_EXEC'))]
    .reduce((s, x) => s + (x?.minutes ?? 0), 0);

  const status = !finder
    ? '⚠️ **The finder failed or returned no usable output.** See the run log.'
    : candidates.length && !verifierRan
      ? '⚠️ **The verifier failed.** No candidate was filed (unverified findings never are). See the run log.'
      : null;

  const report = [
    `**Angle:** \`${angle.id}\` (${angle.title}) · **Date:** ${day.iso}`,
    status ? `\n${status}` : '',
    `\n${finder ? checkedLine(angle.id, day.iso, finder.checked) : '**What was checked:** n/a'}`,
    `\n**Findings:** ${counts.candidates} candidate${counts.candidates === 1 ? '' : 's'} → ${counts.confirmed} verified, ${counts.refuted} refuted, ${counts.duplicate} duplicate${counts.unverified ? `, ${counts.unverified} unverified` : ''}${counts.overCap ? `, ${counts.overCap} over the nightly cap` : ''}.`,
    survivors.length
      ? `\n${survivors.map((f) => findingLine(f, { critIssue: critIssues[f.fp] })).join('\n')}`
      : '\n0 findings tonight.',
    digest.number ? `\nAdded to the weekly digest #${digest.number}${digest.skipped ? ` (${digest.skipped} not added: digest is full)` : ''}.` : '',
    refuted.length
      ? `\n<details><summary>Refuted by the verifier (${refuted.length})</summary>\n\n${refuted.map(refutedLine).join('\n')}\n\n</details>`
      : '',
    duplicates.length
      ? `\n<details><summary>Duplicates of earlier findings (${duplicates.length})</summary>\n\n${duplicates.map((f) => `- ${oneLine(f.title, 200)} — \`${oneLine(f.file, 200)}:${f.line}\` = \`${f.duplicateOf}\``).join('\n')}\n\n</details>`
      : '',
    errors.length ? `\n⚠️ **Some GitHub writes failed:**\n${errors.map((e) => `- ${e}`).join('\n')}` : '',
    `\n**Usage:** ${stats.join(' · ')} · **agent time ${total.toFixed(1)} min** (Claude subscription usage).`,
    `\nLog: ${runUrl()}`,
  ].filter(Boolean).join('\n');

  summary(report);

  if (!weekly) {
    const previous = attempt('list previous reports', () => JSON.parse(gh(['issue', 'list', '--label', 'report',
      '--label', 'audit', '--state', 'open', '--limit', '50', '--json', 'number,labels']))
      .filter((i) => i.labels.some((l) => l.name === 'audit-test') === isTest()), []);
    const n = attempt('daily report', () => createIssue({
      title: `Audit report ${day.iso}${isTest() ? ' [test]' : ''}`,
      labels: ['audit', 'report'],
      assignee: owner,
      body: `${report}\n\n_Daily report (\`settings.report: daily\` in \`.github/audit/angles.yml\`). Yesterday's report is closed automatically._`,
    }), null);
    // Keep yesterday's report open if today's could not be filed.
    if (n) for (const p of previous) attempt(`close report #${p.number}`, () => gh(['issue', 'close', String(p.number), '--reason', 'completed']));
    console.log(`report issue #${n}`);
  }
  // Fail the job after everything that could be written was written.
  if (errors.length) process.exitCode = 1;
}

// ------------------------------------------------------------------------ main

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const cmd = process.argv[2];
  const commands = { prepare: cmdPrepare, verify: cmdVerify, file: cmdFile, labels: cmdLabels };
  if (!commands[cmd]) {
    console.error(`usage: audit.mjs ${Object.keys(commands).join('|')}`);
    process.exit(2);
  }
  commands[cmd]();
}
