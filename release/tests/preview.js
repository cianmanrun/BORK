// Explorer preview test over the Chrome DevTools Protocol (Node 22+, no packages).
//   node preview.js ORD_URL PAGE_ID [OUT.png] [timeout_s]
// timeout_s (default 120) is the longest wait for the page to load, and again for each answer.
// An ord explorer shows an inscription on /inscription/<id> inside
// <iframe sandbox=allow-scripts src=/preview/<id>>: an opaque origin, no form submission,
// no downloads. This opens that page in headless Chrome, waits for the Ordinance page inside
// the frame to load, asks one question with the Enter key and one with the Ask button, clicks
// every link in the frame, and prints what the frame shows. Exit status 0 means both questions
// got an answer and the page was still there after the clicks.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [ordUrl, pageId, outPng = '', timeoutS = '120'] = process.argv.slice(2);
const CHROME = process.env.CHROME || '/opt/google/chrome/chrome';
const PORT = 9334;
const QUESTIONS = { enter: 'What is privacy?', button: 'Cypherpunks write code' };
const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'ord-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--remote-debugging-address=127.0.0.1',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1400,1400', 'about:blank'], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0, frameSession = '', frameContext = 0;
const pending = new Map(), logs = [];
const send = (method, params = {}, sessionId = '') => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
});

// Run an expression inside the preview frame. Chrome may give a sandboxed frame its own
// process (then it is a separate target) or keep it in the page's process.
async function inFrame(expression) {
  if (frameSession) return (await send('Runtime.evaluate', { expression, returnByValue: true }, frameSession)).result.value;
  const tree = (await send('Page.getFrameTree')).frameTree;
  const child = (tree.childFrames || []).find((c) => c.frame.url.includes('/preview/'));
  if (!child) return undefined;
  if (!frameContext) frameContext = (await send('Page.createIsolatedWorld', { frameId: child.frame.id })).executionContextId;
  return (await send('Runtime.evaluate', { expression, contextId: frameContext, returnByValue: true })).result.value;
}

const SHOWN = `(() => {
  const t = (id) => (document.getElementById(id) || {}).innerText || '';
  return { state: document.body && document.body.dataset.state || '', origin: self.origin, stat: t('stat'), model: t('mname'),
    cells: document.querySelectorAll('.cell').length, ok: document.querySelectorAll('.cell.ok').length,
    statement: t('wlead'), address: t('daddr'), wallet_link: !!document.getElementById('dlink'), saves: t('saves'),
    answer_chars: t('gen').length,
    quotes: document.querySelectorAll('#gen .q').length, unverified: document.querySelectorAll('#gen .u').length };
})()`;
// The page writes body[data-state] and never reads it, so each question starts by resetting it:
// "done" afterwards can then only come from this question.
const HOW = {
  enter: (q) => `(() => { const e = document.getElementById('q'); e.value = ${JSON.stringify(q)}; document.body.dataset.state = 'asked';
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })); })()`,
  button: (q) => `(() => { document.getElementById('q').value = ${JSON.stringify(q)}; document.body.dataset.state = 'asked';
    document.getElementById('go').click(); })()`,
};

async function waitFor(test) {
  const deadline = Date.now() + +timeoutS * 1000;
  let shown = {};
  while (Date.now() < deadline) {
    await sleep(250);
    try { shown = (await inFrame(SHOWN)) || {}; } catch (e) { frameContext = 0; continue; }
    if (test(shown)) return { shown, met: true };
  }
  return { shown, met: false };
}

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
    else if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'iframe') {
      frameSession = m.params.sessionId;
      send('Runtime.enable', {}, frameSession); send('Log.enable', {}, frameSession);
    }
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Log.entryAdded') logs.push(m.params.entry.level + ': ' + m.params.entry.text);
  });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1400, deviceScaleFactor: 1, mobile: false });
  const t0 = Date.now();
  const seconds = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
  await send('Page.navigate', { url: `${ordUrl}/inscription/${pageId}` });
  const loaded = await waitFor((s) => s.state === 'ready' || s.state === 'error');
  loaded.shown.at = seconds();
  const frame = await send('Runtime.evaluate', { returnByValue: true,
    expression: `(() => { const f = document.querySelector('iframe'); return f ? { sandbox: f.getAttribute('sandbox'), src: f.getAttribute('src') } : null; })()` });
  const asks = [];
  for (const how of Object.keys(HOW)) {
    if (loaded.shown.state !== 'ready') break;
    const q = QUESTIONS[how];
    await inFrame(HOW[how](q));
    const r = await waitFor((s) => s.state === 'done' || s.state === 'error');
    asks.push({ how, question: q, answered: r.shown.state === 'done' && r.shown.answer_chars > 0, state: r.shown.state,
      quotes: r.shown.quotes, unverified: r.shown.unverified, at: seconds() });
  }
  // A link that navigates the frame would replace the page: click them all, then look again.
  const links = asks.length ? await inFrame(`(() => { const a = [...document.querySelectorAll('a')]; a.forEach((e) => e.click()); return a.length; })()`) : 0;
  await sleep(1000);
  let after = {};
  try { after = (await inFrame(SHOWN)) || {}; } catch (e) { after = {}; }
  const survived = after.state === 'done' && after.ok === loaded.shown.ok;
  if (outPng) fs.writeFileSync(outPng, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const pass = asks.length === Object.keys(HOW).length && asks.every((a) => a.answered) && survived;
  console.log(JSON.stringify({ url: `${ordUrl}/inscription/${pageId}`, frame: frame.result.value,
    frame_process: frameSession ? 'its own' : "the page's", loaded: loaded.shown, asks, links_clicked: links, page_still_there: survived, pass, console: logs.slice(0, 20) }, null, 1));
  ws.close();
  // Chrome writes to its profile until it exits: wait for that, then remove the directory.
  await new Promise((r) => { chrome.once('exit', r); chrome.kill('SIGTERM'); setTimeout(r, 5000); });
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch (e) { console.error('left behind: ' + profile); }
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); chrome.kill('SIGTERM'); process.exit(2); });
