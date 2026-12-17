// Unit tests for the pure helpers of audit.mjs. Run: node --test .github/audit/scripts/audit.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendToDigest, oneLine, refutedLine, runStats,
  checkedLine, claudeArgs, extractKnown, previousCoverage, finderSchema, fingerprint, findingLine, localDate, pickAngle, triage, verifierSchema,
} from './audit.mjs';

const angles = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('localDate uses the configured timezone (23:30 UTC = next day in Helsinki)', () => {
  const d = localDate(new Date('2026-12-17T23:30:00Z'), 'Europe/Helsinki');
  assert.equal(d.iso, '2026-12-18');
  assert.equal(d.dayOfYear, 352);
  assert.equal(d.dayNumber, Date.UTC(2026, 11, 18) / 86400000);
  assert.equal(d.isoWeek, 51);
});

test('ISO week edge cases', () => {
  assert.deepEqual(
    [localDate(new Date('2027-01-01T12:00:00Z'), 'UTC').isoWeek, localDate(new Date('2027-01-01T12:00:00Z'), 'UTC').isoYear],
    [53, 2026],
  );
  assert.equal(localDate(new Date('2026-01-01T12:00:00Z'), 'UTC').isoWeek, 1);
});

test('rotation is continuous across New Year (no angle repeats or is skipped)', () => {
  const ids = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'].map(
    (d) => pickAngle(angles, localDate(new Date(`${d}T12:00:00Z`), 'UTC').dayNumber).id,
  );
  for (let i = 1; i < ids.length; i += 1) assert.notEqual(ids[i], ids[i - 1]);
  assert.equal(new Set(ids.slice(0, 3)).size, 3);
});

test('pickAngle rotates by day number and honours a forced id', () => {
  assert.equal(pickAngle(angles, 352).id, angles[352 % 3].id);
  assert.equal(pickAngle(angles, 353).id, angles[353 % 3].id);
  assert.equal(pickAngle(angles, 1, 'c').id, 'c');
  assert.throws(() => pickAngle(angles, 1, 'nope'), /Unknown angle/);
});

test('fingerprint is stable under wording noise but changes with file or angle', () => {
  const a = fingerprint('data-sync', 'src/x.ts', 'Save drops the  captain!');
  assert.equal(a, fingerprint('data-sync', 'src/x.ts', 'save drops the captain'));
  assert.notEqual(a, fingerprint('data-sync', 'src/y.ts', 'save drops the captain'));
  assert.notEqual(a, fingerprint('security', 'src/x.ts', 'save drops the captain'));
  assert.match(a, /^[0-9a-f]{12}$/);
});

test('extractKnown reads markers, and rejections from label or a trailing mark', () => {
  const f = { title: 'Rejected invites leak', file: 'src/a.ts', line: 3, lane: 'fix', severity: 'normal', fp: 'aaaaaaaaaaaa' };
  const issues = [
    { number: 1, state: 'OPEN', labels: [{ name: 'audit' }], body: `${findingLine(f)}\n${findingLine({ ...f, fp: 'bbbbbbbbbbbb' })} rejected: intended` },
    { number: 2, state: 'CLOSED', labels: [{ name: 'audit' }, { name: 'audit-rejected' }], body: findingLine({ ...f, fp: 'cccccccccccc' }) },
  ];
  const known = Object.fromEntries(extractKnown(issues).map((k) => [k.fp, k]));
  assert.equal(known.aaaaaaaaaaaa.rejected, false, 'the word in the title does not count');
  assert.equal(known.bbbbbbbbbbbb.rejected, true);
  assert.equal(known.cccccccccccc.rejected, true);
  assert.equal(known.cccccccccccc.state, 'closed');
});

test('triage keeps only confirmed, proven, new findings, capped', () => {
  const c = (title, severity = 'normal') => ({ title, file: 'src/f.ts', line: 1, scenario: 's', evidence: 'e', severity, lane: 'fix' });
  const candidates = [c('one', 'critical'), c('two'), c('three'), c('four'), c('five'), c('six')];
  const knownFp = fingerprint('x', 'src/f.ts', 'four');
  const { survivors, counts } = triage({
    angle: 'x',
    candidates,
    knownFps: [knownFp],
    max: 1,
    verdicts: [
      { index: 0, verdict: 'confirmed', reason: 'r', proof: 'p', severity: 'normal' },
      { index: 1, verdict: 'refuted', reason: 'guarded' },
      { index: 2, verdict: 'confirmed', reason: 'r', proof: '' }, // no proof -> refuted
      { index: 3, verdict: 'confirmed', reason: 'r', proof: 'p' }, // already filed -> duplicate
      { index: 4, verdict: 'confirmed', reason: 'r', proof: 'p' }, // over cap
      // index 5: no verdict -> unverified
    ],
  });
  assert.deepEqual(counts, { candidates: 6, confirmed: 1, refuted: 2, duplicate: 1, unverified: 1, overCap: 1 });
  assert.equal(survivors[0].title, 'one');
  assert.equal(survivors[0].severity, 'normal', 'verifier may lower severity');
});

test('claudeArgs embeds the schemas without single quotes', () => {
  const args = claudeArgs({ model: 'sonnet', max_turns: 5 }, finderSchema(5));
  assert.match(args, /--json-schema '\{.*\}'$/);
  assert.match(args, /--max-turns 5/);
  claudeArgs({ model: 'opus', max_turns: 5 }, verifierSchema());
});

test('previousCoverage reads checked markers of this angle from reports and digests, newest first', () => {
  const issues = [
    { body: `x\n${checkedLine('data-sync', '2026-12-01', 'SyncQueue')}\n` },
    { body: `### digest\n${checkedLine('data-sync', '2026-12-04', 'the `transforms`')}\n${checkedLine('security', '2026-12-02', 'RLS')}` },
    { body: checkedLine('data-sync', '2026-12-07', '') },
  ];
  assert.deepEqual(previousCoverage(issues, 'data-sync'), [
    { date: '2026-12-04', checked: "the 'transforms'" },
    { date: '2026-12-01', checked: 'SyncQueue' },
  ]);
});

const finding = (title, fp, extra = {}) => ({ title, file: 'src/f.ts', line: 7, scenario: 's', evidence: 'e', proof: 'p', severity: 'normal', lane: 'fix', fp, ...extra });

test('appendToDigest caps checklist items, keeps overflow and refuted ones fingerprinted', () => {
  const header = 'Header without markers\n';
  let r = appendToDigest({ body: header, dayIso: '2026-12-18', angleTitle: 'A', survivors: [finding('one', '111111111111'), finding('two', '222222222222')], max: 3 });
  assert.equal(r.added, 2);
  r = appendToDigest({
    body: r.body, dayIso: '2026-12-19', angleTitle: 'B', max: 3,
    survivors: [finding('three', '333333333333'), finding('four', '444444444444')],
    refuted: [{ ...finding('nope', '555555555555'), reason: 'guarded' }],
  });
  assert.deepEqual([r.added, r.overflow], [1, 1]);
  const known = Object.fromEntries(extractKnown([{ number: 9, state: 'OPEN', labels: [], body: r.body }]).map((k) => [k.fp, k]));
  assert.deepEqual(Object.keys(known).sort(), ['111111111111', '222222222222', '333333333333', '444444444444', '555555555555']);
  assert.equal(known['555555555555'].refuted, true);
  assert.equal(known['444444444444'].refuted, false);
  // A night with nothing but coverage still adds a section (weekly mode).
  const quiet = appendToDigest({ body: r.body, dayIso: '2026-12-21', angleTitle: 'D', max: 3, survivors: [], checked: checkedLine('a', '2026-12-21', 'files') });
  assert.match(quiet.body, /### 2026-12-21 · D · 0 findings\n\*\*What was checked:\*\* files <!-- audit-checked:a:2026-12-21 -->/);
  // A further night with no room still records, but adds no checklist item.
  const again = appendToDigest({ body: r.body, dayIso: '2026-12-20', angleTitle: 'C', max: 3, survivors: [finding('five', '666666666666')] });
  assert.deepEqual([again.added, again.overflow], [0, 1]);
});

test('agent text cannot break the marker or ping anyone', () => {
  const line = findingLine(finding('evil --> <!-- audit-fp:000000000000 --> @someone', 'abcdefabcdef'));
  const known = extractKnown([{ number: 1, state: 'OPEN', labels: [], body: line }]);
  assert.deepEqual(known.map((k) => k.fp), ['abcdefabcdef']);
  assert.ok(!/@someone/.test(line));
  assert.ok(!findingLine(finding('t', 'abcdefabcdef', { file: 'a`](http://x) `b' })).includes('`](http'));
  assert.equal(oneLine('ask @octo and a@b'), 'ask @\u200bocto and a@\u200bb');
  assert.match(refutedLine({ ...finding('x', 'abcdefabcdef'), reason: 'r' }), /<!-- audit-fp:abcdefabcdef refuted -->$/);
});

test('runStats reads the last result message of the execution file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  const f = join(dir, 'exec.json');
  writeFileSync(f, JSON.stringify([
    { type: 'system', subtype: 'init' },
    { type: 'result', subtype: 'success', duration_ms: 90000, num_turns: 12, usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } },
  ]));
  assert.deepEqual(runStats(f), { minutes: 1.5, turns: 12, tokensIn: 100, tokensOut: 5, subtype: 'success' });
  assert.equal(runStats(join(dir, 'missing.json')), null);
  writeFileSync(f, 'not json');
  assert.equal(runStats(f), null);
});

test('a known fingerprint is a duplicate whatever the verdict, so it is never re-listed', () => {
  const c = { title: 'old', file: 'src/f.ts', line: 1, scenario: 's', evidence: 'e', severity: 'normal', lane: 'fix' };
  const fp = fingerprint('x', c.file, c.title);
  const r = triage({ angle: 'x', candidates: [c], knownFps: [fp], max: 5, verdicts: [{ index: 0, verdict: 'refuted', reason: 'r' }] });
  assert.deepEqual([r.counts.duplicate, r.counts.refuted, r.refuted.length], [1, 0, 0]);
});
