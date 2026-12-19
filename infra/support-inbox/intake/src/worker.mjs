// MatchOps support mail intake (Cloudflare Email Worker).
//
// For every message routed to this Worker:
//   1. forward it to FORWARD_TO (the owner's existing, verified destination), first;
//   2. then, best effort, keep a copy in the private EU R2 bucket bound as MAIL:
//        raw/<id>.eml     the raw MIME message
//        index/<id>.json  a small index entry (headers only, never the body)
//      where <id> = YYYY/MM/DD/<YYYYMMDDTHHMMSSmmmZ>-<8 hex>, so keys sort by time.
//
// Rules:
//   - Storage never fails a delivery: a storage error is logged and swallowed.
//   - A forward error is NOT swallowed. The copy is still stored (so the message
//     is never lost), then the error is rethrown. Email Routing then answers the
//     sending server with a temporary 4xx and that server retries; the triage
//     step dedupes the extra copies by Message-ID.
//   - Logs carry the id, sizes and outcomes only: never addresses, subjects or
//     body text.
//
// FORWARD_TO is a Worker secret (wrangler secret put FORWARD_TO), so the
// address is not in the repo. Deploy and test: infra/support-inbox/README.md.

const HEADER_MAX = 300;

/** Storage id for a message received at `now`; `rand` = 8 hex chars. */
export function messageId(now, rand) {
  const iso = now.toISOString(); // 2026-12-17T21:46:24.853Z
  const day = iso.slice(0, 10).replaceAll('-', '/');
  const stamp = iso.replace(/[-:.]/g, ''); // 20261217T214624853Z
  return `${day}/${stamp}-${rand}`;
}

/** One header value, single line, capped; null when missing. */
export function clip(value, max = HEADER_MAX) {
  if (value == null) return null;
  const s = String(value).replace(/[\r\n\t]+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

/** The index entry for a message (headers only, no body). */
export function indexEntry({ message, id, receivedAt, forwarded, forwardError }) {
  const h = message.headers;
  return {
    v: 1,
    id,
    raw: `raw/${id}.eml`,
    receivedAt,
    envelopeFrom: clip(message.from),
    envelopeTo: clip(message.to),
    from: clip(h.get('from')),
    replyTo: clip(h.get('reply-to')),
    subject: clip(h.get('subject')),
    date: clip(h.get('date')),
    messageId: clip(h.get('message-id')),
    size: message.rawSize ?? null,
    forwarded,
    forwardError: forwardError ? clip(forwardError.name || 'Error', 60) : null,
  };
}

function defaultRand() {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 8);
}

function defaultLog(event, fields) {
  console.log(JSON.stringify({ event, ...fields }));
}

/**
 * Handle one inbound message. `deps` makes time, randomness and logging
 * injectable for tests.
 */
export async function handleEmail(message, env, deps = {}) {
  const now = deps.now ? deps.now() : new Date();
  const rand = deps.rand ? deps.rand() : defaultRand();
  const log = deps.log || defaultLog;
  const id = messageId(now, rand);

  // 1. Forward first: the owner's inbox gets the mail whatever happens below.
  let forwardError = null;
  try {
    if (!env.FORWARD_TO) throw new Error('FORWARD_TO is not set');
    await message.forward(env.FORWARD_TO);
  } catch (err) {
    forwardError = err instanceof Error ? err : new Error(String(err));
  }

  // 2. Store best effort. Raw first, index last: an index entry always has its raw.
  let stored = false;
  let storeError = null;
  try {
    const raw = await new Response(message.raw).arrayBuffer();
    await env.MAIL.put(`raw/${id}.eml`, raw, {
      httpMetadata: { contentType: 'message/rfc822' },
    });
    const entry = indexEntry({
      message,
      id,
      receivedAt: now.toISOString(),
      forwarded: !forwardError,
      forwardError,
    });
    await env.MAIL.put(`index/${id}.json`, JSON.stringify(entry), {
      httpMetadata: { contentType: 'application/json' },
    });
    stored = true;
  } catch (err) {
    storeError = err;
  }

  log('mail-intake', {
    id,
    size: message.rawSize ?? null,
    forwarded: !forwardError,
    forwardError: forwardError ? forwardError.name : null,
    stored,
    storeError: storeError ? storeError.name || 'Error' : null,
  });

  if (forwardError) throw forwardError;
  return { id, stored };
}

const worker = {
  async email(message, env) {
    await handleEmail(message, env);
  },
};

export default worker;
