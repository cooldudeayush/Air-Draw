import { spawn } from 'node:child_process';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9223;
const URL_UNDER_TEST = 'file:///C:/Users/ayush/Desktop/draw%20cam/_gum_test_tmp.html';

const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  `--remote-debugging-port=${PORT}`,
  '--user-data-dir=C:/Users/ayush/AppData/Local/Temp/gumtest_cdp_profile',
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--no-first-run',
  URL_UNDER_TEST,
], { stdio: 'ignore' });

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function getTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const targets = await res.json();
      const page = targets.find(t => t.type === 'page' && t.url.startsWith('file:'));
      if (page) return page;
    } catch {}
    await sleep(500);
  }
  throw new Error('no file: page target found');
}

const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
function send(method, params) {
  return new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

const env = await send('Runtime.evaluate', {
  expression: `JSON.stringify({protocol: location.protocol, secure: window.isSecureContext, md: !!navigator.mediaDevices, gum: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)})`,
  returnByValue: true,
});
console.log('ENV:', env.result.result.value);

const gum = await send('Runtime.evaluate', {
  expression: `navigator.mediaDevices.getUserMedia({video:true}).then(s => 'SUCCESS tracks=' + s.getTracks().length + ' label=' + s.getTracks()[0].label).catch(e => 'FAIL ' + e.name + ': ' + e.message)`,
  awaitPromise: true,
  returnByValue: true,
});
console.log('GUM:', JSON.stringify(gum.result.result.value));

ws.close();
chrome.kill();
process.exit(0);
