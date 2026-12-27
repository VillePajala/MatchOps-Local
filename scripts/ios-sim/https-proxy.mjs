// HTTPS front for `next start` on the CI runner.
//
// The app's CSP has `upgrade-insecure-requests`, so Safari (WebKit) rewrites
// every sub-resource of http://localhost to https:// and the page never
// hydrates. This proxy serves https://localhost:<PORT> with a throwaway
// certificate (its CA is added to the simulator's keychain) and forwards to
// the plain-HTTP Next server.
//
//   node https-proxy.mjs <cert.pem> <key.pem> <listen port> <upstream port>
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const [cert, key, port, upstream] = process.argv.slice(2);
// No keep-alive to the upstream: a reused socket that Next has just closed gives
// ECONNRESET, and a 502 on a JS chunk breaks the page (ChunkLoadError).
const agent = new http.Agent({ keepAlive: false });
const server = https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, (req, res) => {
  const idempotent = req.method === 'GET' || req.method === 'HEAD';
  const send = (attempt) => {
    const up = http.request(
      { host: '127.0.0.1', port: Number(upstream), path: req.url, method: req.method, agent,
        headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host } },
      (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); },
    );
    up.on('error', (e) => {
      console.log(`upstream error (attempt ${attempt}) ${req.method} ${req.url}: ${e.code || e.message}`);
      if (idempotent && attempt < 4 && !res.headersSent) { setTimeout(() => send(attempt + 1), 250 * attempt); return; }
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    if (idempotent) up.end(); else req.pipe(up);
  };
  send(1);
});
// WebSocket / upgrade requests (dev-server HMR): pass the raw socket through.
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(Number(upstream), '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});
server.listen(Number(port), () => console.log(`https://localhost:${port} -> http://127.0.0.1:${upstream}`));
