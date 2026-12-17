// Run: node --test infra/support-inbox/triage/test/triage.test.mjs
// Synthetic data only: no real email content belongs in this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRecipients, isEnabledRecipient, htmlToText, messageRecord, dedupeByMessageId,
  outputSchema, claudeArgs, mergeVerdicts, inline, fenced, countsByCategory,
  dailyIssue, urgentIssue, buildPrompt, isPublicRepoEvent, CATEGORIES,
} from '../triage.mjs';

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

test('public-repo guard', () => {
  assert.equal(isPublicRepoEvent({ repository: { private: false } }), true);
  assert.equal(isPublicRepoEvent({ repository: {} }), true);
  assert.equal(isPublicRepoEvent({ repository: { private: true } }), false);
  assert.equal(isPublicRepoEvent({}), false);
});
