// Headless browser test over the Chrome DevTools Protocol (Node 22+, no packages).
// node browser.js URL OUT.png [timeout_s]
// Opens URL in headless Chrome, waits for body[data-state] to reach "done" (or "error"),
// prints what the page shows and saves a full-page screenshot.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [url, outPng, timeoutS = '300'] = process.argv.slice(2);
const CHROME = process.env.CHROME || '/opt/google/chrome/chrome';
const PORT = 9333;
const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'ord-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--remote-debugging-address=127.0.0.1',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const pending = new Map(), logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;

(async () => {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json(); }
    catch (e) { await sleep(100); }
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Log.entryAdded') logs.push(m.params.entry.level + ': ' + m.params.entry.text);
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  const t0 = Date.now();
  await send('Page.navigate', { url });
  let state = '';
  const marks = {};
  while (Date.now() - t0 < +timeoutS * 1000) {
    await sleep(250);
    try { state = await evaluate('document.body && document.body.dataset.state || ""'); } catch (e) { continue; }
    if (state && !marks[state]) marks[state] = ((Date.now() - t0) / 1000).toFixed(1) + ' s';
    if (state === 'done' || state === 'error') break;
  }
  const info = await evaluate(`(() => {
    const t = (id) => (document.getElementById(id) || {}).innerText || '';
    return { state: document.body.dataset.state, stat: t('stat'), loadlog: t('loadlog'), ver: t('ver'),
      cells: document.querySelectorAll('.cell').length, ok: document.querySelectorAll('.cell.ok').length,
      bad: document.querySelectorAll('.cell.bad').length, passages: [...document.querySelectorAll('#passages .card .title')].map((e) => e.innerText),
      gen: t('gen'), legend: t('legend'), speed: t('speed'), quotes: document.querySelectorAll('#gen .q').length,
      unverified: document.querySelectorAll('#gen .u').length, library: document.querySelectorAll('.doc').length,
      donate: { shown: !document.getElementById('donate').hidden, title: t('dtitle'), address: t('daddr'),
        link: (document.getElementById('dlink') || {}).href || '', pictures: document.querySelectorAll('#donate svg, #donate canvas, #donate img').length },
      saves: [...document.querySelectorAll('#saves button')].map((e) => e.innerText),
      statement: { shown: !document.getElementById('why').hidden, lead: t('wlead'), paragraphs: document.querySelectorAll('#wrest p').length, signed: t('wsig'),
        block: (document.querySelector('#wrest pre.crew') || { textContent: '' }).textContent.split('\\n') },
      model_name: t('mname'), held: t('dheld'), foot: t('foot').slice(-64) };
  })()`);
  await evaluate(`(() => { const m = document.getElementById('wmore'); if (m && !document.getElementById('why').hidden) m.click(); })()`);
  const h = await evaluate('Math.ceil(document.documentElement.scrollHeight)');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: Math.min(h, 4000), deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  // the donation panel alone
  const box = await evaluate(`(() => { const r = document.getElementById('donate').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
  if (box.width && box.height) {
    const crop = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } });
    fs.writeFileSync(outPng.replace(/\.png$/, '.donate.png'), Buffer.from(crop.data, 'base64'));
  }
  console.log(JSON.stringify({ url, timings: marks, ...info, console: logs.slice(0, 20) }, null, 1));
  ws.close();
  // Chrome writes to its profile until it exits: wait for that, then remove the directory.
  await new Promise((r) => { chrome.once('exit', r); chrome.kill('SIGTERM'); setTimeout(r, 5000); });
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch (e) { console.error('left behind: ' + profile); }
  process.exit(info.state === 'done' ? 0 : 1);
})().catch((e) => { console.error(e); chrome.kill('SIGTERM'); process.exit(2); });
