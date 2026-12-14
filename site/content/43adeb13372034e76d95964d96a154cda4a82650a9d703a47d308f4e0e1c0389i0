// Fault injection for the page: a proxy in front of an ord server that fails or damages
// what the page asks for.
//   node faults.js ORD_URL PAGE.html PORT [MODE]
// Serves PAGE.html at / and passes /content/... on to ORD_URL. MODE is one of
//   none            pass everything through
//   flaky           answer the first request for every inscription with HTTP 503
//   corrupt:<id>    flip one bit in that inscription, every time
// Point tests/browser.js at http://127.0.0.1:PORT/ to see what the page does.
'use strict';
const fs = require('fs');
const http = require('http');

const [ordUrl, pageFile, port, mode = 'none'] = process.argv.slice(2);
const seen = new Set();

http.createServer(async (req, res) => {
  const path = req.url.split('?')[0], id = path.split('/').pop();
  try {
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' });
      res.end(fs.readFileSync(pageFile));
      return;
    }
    if (mode === 'flaky' && !seen.has(id)) {
      seen.add(id);
      res.writeHead(503);
      res.end('try again');
      return;
    }
    const r = await fetch(ordUrl + path);
    const body = Buffer.from(await r.arrayBuffer());
    if (mode === 'corrupt:' + id) body[body.length >> 1] ^= 1;
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    res.writeHead(502);
    res.end(String(e));
  }
}).listen(+port, '127.0.0.1', () => console.log('listening on ' + port + ', mode ' + mode));
