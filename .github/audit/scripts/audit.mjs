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
const FP_RE = /<!-- audit-fp:([0-9a-f]{12})(?: [^>]*)? -->/g;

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
  return { iso: `${parts.year}-${parts.month}-${parts.day}`, dayOfYear, isoWeek, isoYear };
}

/** Deterministic rotation: angles[dayOfYear % n], unless an id is forced. */
export function pickAngle(angles, dayOfYear, forcedId) {
  if (!angles?.length) throw new Error('angles.yml has no angles');
  if (forcedId) {
    const a = angles.find((x) => x.id === forcedId);
    if (!a) throw new Error(`Unknown angle "${forcedId}". Known: ${angles.map((x) => x.id).join(', ')}`);
    return a;
  }
  return angles[dayOfYear % angles.length];
}

const normTitle = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Stable id of a finding: angle + file + normalised title. */
export function fingerprint(angle, file, title) {
  return createHash('sha256').update(`${angle}|${file}|${normTitle(title)}`).digest('hex').slice(0, 12);
}

/** One line of text, safe inside an issue body (no HTML comments, no newlines). */
export const oneLine = (s, max = 300) =>
  String(s ?? '').replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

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
        });
      }
    }
  }
  return [...byFp.values()];
}

/** "What was checked" lines of earlier reports for this angle, newest first. */
export function previousCoverage(issues, angleId, limit = 8) {
  const out = [];
  for (const issue of issues) {
    const body = String(issue.body ?? '');
    if (!body.includes(`**Angle:** \`${angleId}\``)) continue;
    const checked = body.match(/\*\*What was checked:\*\* (.+)/)?.[1];
    const date = String(issue.title ?? '').match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if (checked && date && checked !== 'n/a') out.push({ date, checked: oneLine(checked, 600) });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

export function knownListMarkdown(known, limit = 200) {
  if (!known.length) return '_(none yet)_';
  return known
    .slice(-limit)
    .map((k) => `- \`${k.fp}\`${k.rejected ? ' **REJECTED**' : ''} (#${k.issue}) ${k.text.replace(/^- /, '')}`)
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
  const seen = new Set(knownFps);
  candidates.forEach((c, index) => {
    const v = byIndex.get(index);
    const fp = fingerprint(angle, c.file, c.title);
    if (!v) {
      counts.unverified += 1;
      return;
    }
    if (v.verdict === 'refuted' || (v.verdict === 'confirmed' && !String(v.proof ?? '').trim())) {
      counts.refuted += 1;
      refuted.push({ ...c, fp, reason: v.reason });
      return;
    }
    if (v.verdict === 'duplicate' || seen.has(fp)) {
      counts.duplicate += 1;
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
  return { survivors, refuted, counts };
}

export function findingLine(f, { critIssue } = {}) {
  const sev = f.severity === 'critical' ? '🔴 **critical**' : '**normal**';
  const crit = critIssue ? ` → #${critIssue}` : '';
  return `- [ ] ${sev} · ${oneLine(f.title, 200)} — \`${oneLine(f.file, 200)}:${f.line}\` · lane: ${f.lane}${crit} <!-- audit-fp:${f.fp} -->`;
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
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] }).trim();
}

function loadConfig() {
  const cfg = JSON.parse(readFileSync(env('AUDIT_CONFIG_JSON'), 'utf8'));
  cfg.settings = { report: 'daily', max_findings: 5, digest_max_items: 15, timezone: 'UTC', ...cfg.settings };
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
  const json = gh(['issue', 'list', '--label', 'audit', '--state', 'all', '--limit', '500',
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
    gh(['label', 'create', name, '--color', color, '--description', description]);
    console.log(`created label ${name}`);
  }
}

function cmdPrepare() {
  const cfg = loadConfig();
  const day = today(cfg);
  const angle = pickAngle(cfg.angles, day.dayOfYear, env('AUDIT_ANGLE').trim());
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
  summary(`### Nightly audit: \`${angle.id}\` (${day.iso}, day ${day.dayOfYear}, week ${day.isoWeek})\n${known.length} known findings loaded.`);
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
  if (assignee) args.push('--assignee', assignee);
  const url = gh(args, body);
  return Number(url.split('/').pop());
}

function upsertDigest({ cfg, day, angle, survivors, critIssues }) {
  const title = `Audit digest – week ${String(day.isoWeek).padStart(2, '0')} (${day.isoYear})${isTest() ? ' [test]' : ''}`;
  const open = JSON.parse(gh(['issue', 'list', '--label', 'digest', '--state', 'open', '--limit', '50',
    '--json', 'number,title,body']));
  let issue = open.find((i) => i.title === title);
  const header = [
    `Findings from the nightly audit for ISO week ${day.isoWeek}. Report-only: nothing here was changed automatically.`,
    '',
    '- Tick an item when it is fixed or turned into its own issue.',
    '- To **reject** an item, edit this issue and write `rejected` (and a short reason) at the very end of its line. It will not be filed again, and the finder is told not to raise it.',
    '- See `.github/audit/README.md`.',
    '',
  ].join('\n');
  const body = issue?.body ?? header;
  const current = (body.match(FP_RE) ?? []).length;
  const room = Math.max(0, cfg.settings.digest_max_items - current);
  const add = survivors.slice(0, room);
  const skipped = survivors.length - add.length;
  if (!add.length) return { number: issue?.number ?? null, added: 0, skipped };
  const section = [
    `\n### ${day.iso} · ${angle.title}`,
    ...add.map((f) => `${findingLine(f, { critIssue: critIssues[f.fp] })}\n${findingDetails(f)}`),
  ].join('\n');
  const newBody = `${body.trimEnd()}\n${section}\n`;
  if (issue) {
    gh(['issue', 'edit', String(issue.number), '--body-file', '-'], newBody);
  } else {
    const assignee = cfg.settings.report === 'weekly' ? env('GITHUB_REPOSITORY_OWNER') || undefined : undefined;
    issue = { number: createIssue({ title, body: newBody, labels: ['audit', 'digest'], assignee }) };
  }
  return { number: issue.number, added: add.length, skipped };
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

  const { survivors, refuted, counts } = triage({
    angle: angle.id,
    candidates,
    verdicts: verifierRan ? verifier.verdicts : [],
    knownFps: known.map((k) => k.fp),
    max: cfg.settings.max_findings,
  });

  const owner = env('GITHUB_REPOSITORY_OWNER') || undefined;
  const critIssues = {};
  for (const f of survivors.filter((x) => x.severity === 'critical')) {
    critIssues[f.fp] = createIssue({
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
    });
  }

  const digest = survivors.length
    ? upsertDigest({ cfg, day, angle, survivors, critIssues })
    : { number: null, added: 0, skipped: 0 };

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
    `\n**What was checked:** ${finder ? oneLine(finder.checked, 1500) : 'n/a'}`,
    `\n**Findings:** ${counts.candidates} candidates → ${counts.confirmed} verified, ${counts.refuted} refuted, ${counts.duplicate} duplicate${counts.unverified ? `, ${counts.unverified} unverified` : ''}${counts.overCap ? `, ${counts.overCap} over the nightly cap` : ''}.`,
    survivors.length
      ? `\n${survivors.map((f) => findingLine(f, { critIssue: critIssues[f.fp] })).join('\n')}`
      : '\n0 findings tonight.',
    digest.number ? `\nAdded to the weekly digest #${digest.number}${digest.skipped ? ` (${digest.skipped} not added: digest is full)` : ''}.` : '',
    refuted.length
      ? `\n<details><summary>Refuted by the verifier (${refuted.length})</summary>\n\n${refuted.map((f) => `- ${oneLine(f.title, 200)} — \`${oneLine(f.file, 200)}:${f.line}\`: ${oneLine(f.reason, 400)}`).join('\n')}\n\n</details>`
      : '',
    `\n**Usage:** ${stats.join(' · ')} · **agent time ${total.toFixed(1)} min** (Claude subscription usage).`,
    `\nLog: ${runUrl()}`,
  ].filter(Boolean).join('\n');

  summary(report);

  if (cfg.settings.report === 'daily') {
    const previous = JSON.parse(gh(['issue', 'list', '--label', 'report', '--label', 'audit', '--state', 'open',
      '--limit', '50', '--json', 'number,labels']))
      .filter((i) => i.labels.some((l) => l.name === 'audit-test') === isTest());
    const n = createIssue({
      title: `Audit report ${day.iso}${isTest() ? ' [test]' : ''}`,
      labels: ['audit', 'report'],
      assignee: owner,
      body: `${report}\n\n_Daily report (\`settings.report: daily\` in \`.github/audit/angles.yml\`). Yesterday's report is closed automatically._`,
    });
    for (const p of previous) gh(['issue', 'close', String(p.number), '--reason', 'completed']);
    console.log(`report issue #${n}`);
  }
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
