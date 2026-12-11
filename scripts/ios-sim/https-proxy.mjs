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

const [cert, key, port, upstream] = process.argv.slice(2);
const server = https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, (req, res) => {
  const up = http.request(
    { host: '127.0.0.1', port: Number(upstream), path: req.url, method: req.method,
      headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host } },
    (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); },
  );
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
});
server.listen(Number(port), () => console.log(`https://localhost:${port} -> http://127.0.0.1:${upstream}`));
