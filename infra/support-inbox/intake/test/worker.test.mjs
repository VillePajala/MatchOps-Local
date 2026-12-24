// Run: node --test infra/support-inbox/intake/test/worker.test.mjs
// Synthetic messages only: no real email content belongs in this repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { messageId, clip, handleEmail } from '../src/worker.mjs';

const NOW = new Date('2026-12-17T21:46:24.853Z');
const RAW =
  'From: Test Sender <sender@example.com>\r\n' +
  'To: inbox-test@match-ops.com\r\n' +
  'Subject: Hello\r\n' +
  'Message-ID: <abc@example.com>\r\n' +
  'Date: Wed, 17 Dec 2026 21:46:00 +0000\r\n' +
  '\r\n' +
  'Body text that must never reach the index or the logs.\r\n';

function fakeMessage({ forwardImpl } = {}) {
  const calls = { forward: [] };
  const message = {
    from: 'sender@example.com',
    to: 'inbox-test@match-ops.com',
    headers: new Headers({
      from: 'Test Sender <sender@example.com>',
      subject: 'Hello',
      'message-id': '<abc@example.com>',
      date: 'Wed, 17 Dec 2026 21:46:00 +0000',
    }),
    raw: new Blob([RAW]).stream(),
    rawSize: RAW.length,
    async forward(addr) {
      calls.forward.push(addr);
      if (forwardImpl) return forwardImpl(addr);
    },
  };
  return { message, calls };
}

function fakeBucket({ failOn } = {}) {
  const objects = new Map();
  return {
    objects,
    async put(key, value, opts) {
      if (failOn && key.startsWith(failOn)) throw new Error('R2 down');
      const bytes = typeof value === 'string' ? value : new TextDecoder().decode(value);
      objects.set(key, { bytes, opts });
    },
  };
}

const deps = (logs) => ({ now: () => NOW, rand: () => 'a1b2c3d4', log: (e, f) => logs.push({ e, ...f }) });

test('messageId is date-prefixed and sorts by time', () => {
  assert.equal(messageId(NOW, 'a1b2c3d4'), '2026/12/17/20261217T214624853Z-a1b2c3d4');
  const later = messageId(new Date('2026-12-17T21:46:25.001Z'), '00000000');
  assert.ok(later > messageId(NOW, 'ffffffff'));
});

test('clip flattens header injection and caps length', () => {
  assert.equal(clip('a\r\nBcc: x'), 'a Bcc: x');
  assert.equal(clip('x'.repeat(500)).length, 300);
  assert.equal(clip(undefined), null);
});

test('forwards first, then stores raw and an index entry without the body', async () => {
  const logs = [];
  const order = [];
  const { message, calls } = fakeMessage({ forwardImpl: () => order.push('forward') });
  const bucket = fakeBucket();
  const origPut = bucket.put.bind(bucket);
  bucket.put = async (k, v, o) => { order.push(k.split('/')[0]); return origPut(k, v, o); };

  const res = await handleEmail(message, { FORWARD_TO: 'owner@example.com', MAIL: bucket }, deps(logs));

  assert.deepEqual(calls.forward, ['owner@example.com']);
  assert.deepEqual(order, ['forward', 'raw', 'index']);
  assert.equal(res.stored, true);
  const id = '2026/12/17/20261217T214624853Z-a1b2c3d4';
  assert.equal(bucket.objects.get(`raw/${id}.eml`).bytes, RAW);
  const entry = JSON.parse(bucket.objects.get(`index/${id}.json`).bytes);
  assert.equal(entry.subject, 'Hello');
  assert.equal(entry.messageId, '<abc@example.com>');
  assert.equal(entry.envelopeTo, 'inbox-test@match-ops.com');
  assert.equal(entry.forwarded, true);
  assert.equal(entry.raw, `raw/${id}.eml`);
  assert.ok(!JSON.stringify(entry).includes('Body text'), 'index must not carry the body');
});

test('logs carry no addresses, subject or body', async () => {
  const logs = [];
  const { message } = fakeMessage();
  await handleEmail(message, { FORWARD_TO: 'owner@example.com', MAIL: fakeBucket() }, deps(logs));
  const text = JSON.stringify(logs);
  for (const secret of ['example.com', 'match-ops.com', 'Hello', 'Body text']) {
    assert.ok(!text.includes(secret), `log leaked ${secret}`);
  }
  assert.equal(logs[0].forwarded, true);
  assert.equal(logs[0].stored, true);
});

test('a storage failure never fails the delivery', async () => {
  const logs = [];
  const { message, calls } = fakeMessage();
  const res = await handleEmail(message, { FORWARD_TO: 'owner@example.com', MAIL: fakeBucket({ failOn: 'raw/' }) }, deps(logs));
  assert.equal(calls.forward.length, 1);
  assert.equal(res.stored, false);
  assert.equal(logs[0].storeError, 'Error');
});

test('no index entry when the raw copy failed', async () => {
  const { message } = fakeMessage();
  const bucket = fakeBucket({ failOn: 'raw/' });
  await handleEmail(message, { FORWARD_TO: 'o@example.com', MAIL: bucket }, deps([]));
  assert.equal(bucket.objects.size, 0);
});

test('a forward failure still stores the copy, then rethrows (sender retries)', async () => {
  const logs = [];
  const { message } = fakeMessage({ forwardImpl: () => { throw new TypeError('destination unavailable'); } });
  const bucket = fakeBucket();
  await assert.rejects(
    handleEmail(message, { FORWARD_TO: 'owner@example.com', MAIL: bucket }, deps(logs)),
    /destination unavailable/,
  );
  const [, entryObj] = [...bucket.objects].find(([k]) => k.startsWith('index/'));
  const entry = JSON.parse(entryObj.bytes);
  assert.equal(entry.forwarded, false);
  assert.equal(entry.forwardError, 'TypeError');
  assert.equal(logs[0].forwarded, false);
});

test('a missing FORWARD_TO secret stores the copy and fails loudly', async () => {
  const { message, calls } = fakeMessage();
  const bucket = fakeBucket();
  await assert.rejects(handleEmail(message, { MAIL: bucket }, deps([])), /FORWARD_TO/);
  assert.equal(calls.forward.length, 0);
  assert.equal(bucket.objects.size, 2);
});

test('default export wires the email handler', async () => {
  const { message, calls } = fakeMessage();
  const bucket = fakeBucket();
  const orig = console.log;
  console.log = () => {};
  try {
    await worker.email(message, { FORWARD_TO: 'owner@example.com', MAIL: bucket });
  } finally {
    console.log = orig;
  }
  assert.equal(calls.forward.length, 1);
  assert.equal(bucket.objects.size, 2);
});
