// Run: node --test infra/support-inbox/triage/test/triage.test.mjs
// Synthetic data only: no real email content belongs in this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseRecipients, isEnabledRecipient, htmlToText, messageRecord, dedupeByMessageId,
  outputSchema, claudeArgs, mergeVerdicts, inline, fenced, countsByCategory,
  dailyIssue, urgentIssue, buildPrompt, isPrivateRepoEvent, CATEGORIES,
  keyTime, selectBatch, idHash, nextSeen, io, cmdFetch, cmdFile, SETTLE_MS,
} from '../triage.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'triage.mjs');

const entry = (over = {}) => ({
  receivedAt: '2026-12-17T21:00:00.000Z',
  envelopeTo: 'inbox-test@match-ops.com',
  envelopeFrom: 'bounce@example.com',
  subject: 'Index subject',
  messageId: '<m1@example.com>',
  ...over,
});
const parsed = (over = {}) => ({
  from: { name: 'Test Coach', address: 'coach@example.com' },
  subject: 'Synkka ei toimi',
  messageId: '<m1@example.com>',
  text: 'Pelit katosivat.',
  attachments: [],
  ...over,
});

test('recipients: default is the test address only; matching is case-insensitive', () => {
  assert.deepEqual(parseRecipients(''), ['inbox-test@match-ops.com']);
  assert.deepEqual(parseRecipients(' A@x.fi ,b@x.fi,'), ['a@x.fi', 'b@x.fi']);
  assert.equal(isEnabledRecipient({ envelopeTo: 'Inbox-Test@match-ops.com' }, parseRecipients('')), true);
  assert.equal(isEnabledRecipient({ envelopeTo: 'support@match-ops.com' }, parseRecipients('')), false);
  assert.equal(isEnabledRecipient({}, parseRecipients('')), false);
});

test('htmlToText drops scripts/styles and decodes basic entities once', () => {
  const t = htmlToText('<style>p{}</style><p>Hei&nbsp;&amp;lt;</p><script>x()</script><br>rivi');
  assert.equal(t, 'Hei &lt;\n\nrivi');
});

test('messageRecord prefers parsed headers, falls back to the index, caps text', () => {
  const r = messageRecord(3, entry(), parsed({ text: 'x'.repeat(13000), attachments: [{ filename: 'a.png', mimeType: 'image/png', content: new Uint8Array(5) }] }));
  assert.equal(r.n, 3);
  assert.equal(r.from.address, 'coach@example.com');
  assert.equal(r.subject, 'Synkka ei toimi');
  assert.equal(r.text.length, 12000);
  assert.equal(r.truncated, true);
  assert.deepEqual(r.attachments, [{ filename: 'a.png', mimeType: 'image/png', size: 5 }]);
  const r2 = messageRecord(1, entry(), { html: '<p>Vain html</p>' });
  assert.equal(r2.text, 'Vain html');
  assert.equal(r2.from.address, 'bounce@example.com');
  assert.equal(r2.subject, 'Index subject');
});

test('dedupe drops repeat deliveries of one Message-ID, keeps id-less mail', () => {
  const recs = [{ n: 1, messageId: '<a>' }, { n: 2, messageId: '<a>' }, { n: 3, messageId: null }, { n: 4, messageId: null }];
  const { records, dropped } = dedupeByMessageId(recs);
  assert.deepEqual(records.map((r) => r.n), [1, 3, 4]);
  assert.equal(dropped, 1);
});

test('schema and args: read-only tools, schema embedded and shell-safe', () => {
  const s = outputSchema();
  assert.deepEqual(s.properties.items.items.properties.category.enum, CATEGORIES);
  const args = claudeArgs();
  assert.match(args, /--allowedTools "Read,Glob"/);
  assert.match(args, /--disallowedTools "[^"]*Bash[^"]*WebFetch/);
  const json = args.match(/--json-schema '(.*)'$/s)[1].replace(/'\\''/g, "'");
  assert.deepEqual(JSON.parse(json), s);
});

test('merge: GDPR requests are always urgent; missing verdicts are urgent and unclassified; spam has no draft', () => {
  const recs = [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }];
  const out = {
    items: [
      { n: 1, category: 'account_data_request', urgent: false, urgentReason: '', language: 'fi', summary: 's', suggestedAction: 'a', draftReply: 'd' },
      { n: 2, category: 'spam', urgent: false, urgentReason: '', language: 'en', summary: '', suggestedAction: '', draftReply: 'should vanish' },
      { n: 4, category: 'nonsense', urgent: false },
    ],
  };
  const m = mergeVerdicts(recs, out);
  assert.equal(m[0].urgent, true);
  assert.match(m[0].urgentReason, /GDPR/);
  assert.equal(m[1].draftReply, '');
  assert.equal(m[2].classified, false);
  assert.equal(m[2].urgent, true);
  assert.equal(m[3].classified, false);
  assert.deepEqual(countsByCategory(m), { bug: 0, question: 0, feature_request: 0, account_data_request: 1, spam: 1, other: 2 });
});

test('inline defuses mentions, comments, tags and newlines', () => {
  const s = inline('@owner <!-- x --> <img src=x>\nline|`');
  assert.ok(!s.includes('@o'), 'mention defused');
  assert.ok(!s.includes('<!--') && !s.includes('<img'));
  assert.ok(!s.includes('\n') && !s.includes('|') && !s.includes('`'));
});

test('fenced content cannot close its own fence', () => {
  const f = fenced('a\n```\n# heading');
  const fence = f.split('\n')[0].replace('text', '');
  assert.ok(fence.length > 3);
  assert.ok(f.endsWith(fence));
});

test('daily issue lists every message with a checklist; urgent issue carries the item', () => {
  const recs = [messageRecord(1, entry(), parsed()), messageRecord(2, entry(), parsed({ subject: 'Kysymys', messageId: '<m2>' }))];
  const merged = mergeVerdicts(recs, { items: [
    { n: 1, category: 'bug', urgent: true, urgentReason: 'data loss', language: 'fi', summary: 'Games vanished', suggestedAction: 'Check sync', draftReply: 'Hei,\n\nkiitos.\n\nVille / MatchOps' },
    { n: 2, category: 'question', urgent: false, urgentReason: '', language: 'fi', summary: 'How to', suggestedAction: 'Answer', draftReply: 'Hei' },
  ] });
  const d = dailyIssue(merged, { date: '2026-12-18', skipped: 2, dropped: 1 });
  assert.equal(d.title, 'Support triage 2026-12-18: 2 new, 1 urgent');
  assert.match(d.body, /- \[ \] 1\. 🔴 Bug report: Synkka ei toimi/);
  assert.match(d.body, /- \[ \] 2\. Question: Kysymys/);
  assert.match(d.body, /2 message\(s\) to addresses not enabled/);
  assert.match(d.body, /nothing was sent/);
  assert.match(d.body, /coach@\u200bexample\.com/);
  const u = urgentIssue(merged[0], { date: '2026-12-18', dailyTitle: d.title });
  assert.match(u.title, /^URGENT support \(2026-12-18\): Bug report/);
  assert.match(u.body, /data loss/);
});

test('prompt lists the files and the style guide', () => {
  const p = buildPrompt({ base: 'BASE', files: ['/w/messages/1.json'], styleGuide: '/g.md' });
  assert.match(p, /^BASE/);
  assert.match(p, /- \/w\/messages\/1\.json/);
  assert.match(p, /\/g\.md/);
  assert.match(buildPrompt({ base: 'B', files: [], styleGuide: null }), /No Finnish style guide/);
});

test('private-repo guard fails closed', () => {
  assert.equal(isPrivateRepoEvent({ repository: { private: true } }), true);
  assert.equal(isPrivateRepoEvent({ repository: { private: false } }), false);
  assert.equal(isPrivateRepoEvent({ repository: {} }), false);
  assert.equal(isPrivateRepoEvent({}), false);
  assert.equal(isPrivateRepoEvent(null), false);
});

test('in Actions, the script refuses to run without a private-repo event', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-guard-'));
  const ev = path.join(tmp, 'event.json');
  fs.writeFileSync(ev, JSON.stringify({ repository: { private: false } }));
  for (const extra of [{ GITHUB_EVENT_PATH: ev }, { GITHUB_EVENT_PATH: '' }]) {
    const r = spawnSync(process.execPath, [SCRIPT, 'fetch'], {
      env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true', TRIAGE_WORK: path.join(tmp, 'w'), ...extra },
      encoding: 'utf8',
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Refusing to run/);
  }
});

const K = (iso, r = 'aaaaaaaa') => {
  const stamp = iso.replace(/[-:.]/g, '');
  return `index/${iso.slice(0, 10).replaceAll('-', '/')}/${stamp}-${r}.json`;
};

test('keyTime reads the receive time from an index key', () => {
  assert.equal(keyTime(K('2026-12-17T21:46:24.853Z')), Date.parse('2026-12-17T21:46:24.853Z'));
  assert.equal(keyTime('index/garbage.json'), null);
});

test('selectBatch: after the cursor, capped, and never past an unsettled key', () => {
  const now = Date.parse('2026-12-18T06:00:00.000Z');
  const old1 = K('2026-12-18T01:00:00.000Z', '00000001');
  const old2 = K('2026-12-18T02:00:00.000Z', '00000002');
  const old3 = K('2026-12-18T03:00:00.000Z', '00000003');
  const fresh = K(new Date(now - SETTLE_MS + 1000).toISOString(), '00000004');
  const after = K('2026-12-18T05:59:00.000Z', '00000005');
  assert.deepEqual(selectBatch([old3, fresh, old1, old2, after], { cursor: old1, nowMs: now, max: 25 }), { take: [old2, old3], lastKey: old3, foreign: [] });
  assert.deepEqual(selectBatch([old1, old2, old3], { cursor: '', nowMs: now, max: 2 }), { take: [old1, old2], lastKey: old2, foreign: [] });
  assert.deepEqual(selectBatch([fresh], { cursor: old1, nowMs: now }), { take: [], lastKey: old1, foreign: [] });
  // A foreign key never stalls the triage: it is passed over and reported.
  const odd = 'index/2026/12/18/manual-upload.json';
  const r = selectBatch([old1, odd, old2], { cursor: '', nowMs: now, max: 25 });
  assert.deepEqual(r.take, [old1, old2]);
  assert.deepEqual(r.foreign, [odd]);
  assert.equal(r.lastKey, [old1, odd, old2].sort().at(-1));
});

test('idHash is stable, case-insensitive, and not the raw id; nextSeen caps and dedupes', () => {
  assert.equal(idHash('<A@x>'), idHash(' <a@x> '));
  assert.ok(!idHash('<a@x>').includes('@'));
  assert.equal(idHash(null), null);
  assert.deepEqual(nextSeen(['a', 'b', 'c'], ['b', 'd'], 3), ['c', 'b', 'd']);
});

test('agent args deny reads of process info, system files and the raw mail', () => {
  const args = claudeArgs({ workDir: '/w/.triage-work' });
  assert.match(args, /Read\(\/\/proc\/\*\*\)/);
  assert.match(args, /Read\(\/\/w\/\.triage-work\/raw\/\*\*\)/);
  assert.match(args, /Glob\(\/\/etc\/\*\*\)/);
  assert.match(args, /Read\(\/\/w\/\.triage-work\/records\.json\)/);
});

test('inline defuses issue cross-references', () => {
  assert.ok(!/#\d/.test(inline('see #12 and owner/repo#3')));
});

test('inline neutralises markdown links and images', () => {
  const s = inline('click [here](https://evil.example) ![x](https://t.example/p.png)');
  assert.ok(!/(^|[^\\])\[/.test(s), 'every [ is escaped');
  assert.ok(!/(^|[^\\])!/.test(s), 'every ! is escaped');
  assert.match(s, /https:\/\/evil\.example/, 'the URL itself stays visible');
  assert.equal(inline('Hei! [x]', 100, { markdown: false }), 'Hei! [x]', 'titles are plain text');
});

// ---- command paths with fake I/O ----

function fakeR2(objects) {
  const calls = [];
  const aws = (args, { input } = {}) => {
    calls.push(args.join(' '));
    if (args[0] === 's3api') {
      const i = args.indexOf('--start-after');
      const after = i >= 0 ? args[i + 1] : '';
      return JSON.stringify({ Contents: Object.keys(objects).filter((k) => k.startsWith('index/') && k > after).map((Key) => ({ Key })) });
    }
    const [src, dst] = [args[2], args[3]];
    if (dst === '-') {
      const key = src.replace(/^s3:\/\/[^/]+\//, '');
      if (!(key in objects)) {
        const e = new Error('404');
        e.stderr = 'An error occurred (404) when calling the HeadObject operation: Not Found';
        throw e;
      }
      return objects[key];
    }
    objects[dst.replace(/^s3:\/\/[^/]+\//, '')] = input;
    return '';
  };
  return { aws, calls };
}

function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
  const origLog = console.log; const origErr = console.error;
  console.log = () => {}; console.error = () => {};
  try { return fn(); } finally {
    console.log = origLog; console.error = origErr;
    for (const k of Object.keys(vars)) { if (old[k] == null) delete process.env[k]; else process.env[k] = old[k]; }
  }
}

test('fetch: takes settled entries of enabled recipients, skips already-seen Message-IDs', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-w-'));
  const a = K('2026-12-18T01:00:00.000Z', '0000000a');
  const b = K('2026-12-18T01:01:00.000Z', '0000000b');
  const c = K('2026-12-18T01:02:00.000Z', '0000000c');
  const idx = (key, to, mid) => JSON.stringify({ envelopeTo: to, messageId: mid, raw: key.replace('index/', 'raw/').replace('.json', '.eml') });
  const objects = {
    [a]: idx(a, 'inbox-test@match-ops.com', '<new@x>'),
    [b]: idx(b, 'support@match-ops.com', '<other@x>'),
    [c]: idx(c, 'inbox-test@match-ops.com', '<old@x>'),
    [a.replace('index/', 'raw/').replace('.json', '.eml')]: Buffer.from('RAW-A'),
    'state/seen-message-ids.json': JSON.stringify({ ids: [idHash('<old@x>')] }),
  };
  const r2 = fakeR2(objects);
  const orig = { ...io };
  io.aws = r2.aws; io.now = () => new Date('2026-12-18T06:00:00.000Z');
  try {
    withEnv({ TRIAGE_WORK: work, TRIAGE_RECIPIENTS: '', GITHUB_ACTIONS: null, GITHUB_OUTPUT: null, GITHUB_STEP_SUMMARY: null }, () => cmdFetch());
  } finally { Object.assign(io, orig); }
  const batch = JSON.parse(fs.readFileSync(path.join(work, 'batch.json'), 'utf8'));
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].key, a);
  assert.equal(batch.skipped, 1);
  assert.equal(batch.duplicates, 1);
  assert.equal(batch.lastKey, c);
  assert.equal(fs.readFileSync(path.join(work, 'raw', '1.eml'), 'utf8'), 'RAW-A');
  assert.ok(r2.calls.some((c2) => c2.includes('--max-items')), 'caps the CLI total, not just a page');
});

function fileFixture() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-f-'));
  const rec = messageRecord(1, entry(), parsed());
  fs.writeFileSync(path.join(work, 'batch.json'), JSON.stringify({ cursor: 'index/old', lastKey: 'index/new', items: [{ n: 1, key: 'index/new', hash: 'h1' }], skipped: 0, duplicates: 0 }));
  fs.writeFileSync(path.join(work, 'records.json'), JSON.stringify({ records: [rec], dropped: 0 }));
  return work;
}
const AGENT_OUT = JSON.stringify({ items: [{ n: 1, category: 'account_data_request', urgent: true, urgentReason: 'GDPR', language: 'fi', summary: 's', suggestedAction: 'a', draftReply: 'd' }] });

test('file: daily issue first, then progress saved, then urgent issue; assignee falls back', () => {
  const work = fileFixture();
  const objects = {};
  const r2 = fakeR2(objects);
  const ghCalls = [];
  const orig = { ...io };
  io.aws = r2.aws;
  io.gh = (args) => { ghCalls.push(args); if (args.includes('--assignee')) throw new Error('not assignable'); return 'https://x/issues/1'; };
  try {
    withEnv({ TRIAGE_WORK: work, TRIAGE_OUTPUT: AGENT_OUT, TRIAGE_OWNER: 'someone', GITHUB_REPOSITORY: 'o/r', GITHUB_ACTIONS: null, GITHUB_STEP_SUMMARY: null }, () => cmdFile());
  } finally { Object.assign(io, orig); }
  const created = ghCalls.filter((a) => !a.includes('--assignee'));
  assert.equal(created.length, 2, 'daily + urgent, both retried without assignee');
  assert.match(created[0][created[0].indexOf('--title') + 1], /^Support triage/);
  assert.match(created[1][created[1].indexOf('--title') + 1], /^URGENT support/);
  assert.equal(JSON.parse(objects['state/triage-cursor.json']).lastKey, 'index/new');
  assert.deepEqual(JSON.parse(objects['state/seen-message-ids.json']).ids, ['h1']);
});

test('file: no agent output keeps the cursor and files nothing', () => {
  const work = fileFixture();
  const r = spawnSync(process.execPath, [SCRIPT, 'file'], {
    env: { PATH: '/nonexistent', TRIAGE_WORK: work, TRIAGE_OUTPUT: '' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cursor kept/);
});

test('file: a failed urgent issue does not undo progress (no duplicate daily issue next run)', () => {
  const work = fileFixture();
  const objects = {};
  const r2 = fakeR2(objects);
  const orig = { ...io };
  const exit = process.exit;
  let code = null;
  io.aws = r2.aws;
  io.gh = (args) => { if (args[args.indexOf('--title') + 1].startsWith('URGENT')) throw new Error('rate limited'); return 'https://x/issues/1'; };
  process.exit = (c) => { code = c; throw new Error('exit'); };
  try {
    withEnv({ TRIAGE_WORK: work, TRIAGE_OUTPUT: AGENT_OUT, TRIAGE_OWNER: '', GITHUB_REPOSITORY: 'o/r', GITHUB_ACTIONS: null, GITHUB_STEP_SUMMARY: null }, () => {
      assert.throws(() => cmdFile(), /exit/);
    });
  } finally { Object.assign(io, orig); process.exit = exit; }
  assert.equal(code, 1, 'the run still fails so the owner hears about it');
  assert.equal(JSON.parse(objects['state/triage-cursor.json']).lastKey, 'index/new');
});
