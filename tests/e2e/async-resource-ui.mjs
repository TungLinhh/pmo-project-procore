import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

const root = new URL('../..', import.meta.url).pathname;
const temp = mkdtempSync(join(tmpdir(), 'pmo-resource-ui-'));
let server, browser;
try {
  const entry = join(temp, 'probe.jsx');
  writeFileSync(entry, `
import React, {useState} from ${JSON.stringify(join(root, 'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(join(root, 'node_modules/react-dom/client.js'))};
import {useAsyncResource} from ${JSON.stringify(join(root, 'frontend/src/hooks/useAsyncResource.js'))};
window.requests=[];
function Probe(){
  const [key,setKey]=useState('A'),[tick,setTick]=useState(0);
  const resource=useAsyncResource(key,()=>new Promise((resolve,reject)=>window.requests.push({key,resolve,reject})), 'EMPTY');
  window.setResourceKey=setKey;window.reloadResource=resource.reload;window.rerenderResource=()=>setTick(v=>v+1);
  return <pre id="state">{JSON.stringify({key,tick,data:resource.data,loading:resource.loading,error:resource.error?.message||null})}</pre>;
}
const app=createRoot(document.getElementById('root'));app.render(<Probe/>);window.unmountProbe=()=>app.unmount();
`);
  await build({ configFile: false, logLevel: 'error', root,
    build: { outDir: join(temp, 'dist'), emptyOutDir: true, rollupOptions: { input: entry, output: { entryFileNames: 'app.js' } } },
    esbuild: { jsx: 'transform' },
  });
  server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(readFileSync(join(temp, 'dist/app.js'))); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<div id="root"></div><script type="module" src="/app.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const count = n => page.waitForFunction(n => window.requests?.length === n, n);
  const state = () => page.locator('#state').textContent().then(JSON.parse);
  await count(1);
  assert.equal((await state()).loading, true);
  await page.evaluate(() => window.setResourceKey('B')); await count(2);
  await page.evaluate(() => window.requests[0].resolve('STALE A'));
  assert.equal((await state()).data, 'EMPTY');
  await page.evaluate(() => window.requests[1].reject(new Error('B failed')));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).error === 'B failed');
  await page.evaluate(() => window.reloadResource()); await count(3);
  assert.equal((await state()).error, null);
  await page.evaluate(() => window.requests[2].resolve('B DATA'));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).data === 'B DATA');
  await page.evaluate(() => window.rerenderResource());
  assert.equal(await page.evaluate(() => window.requests.length), 3, 'loader identity changes must not refetch');
  await page.evaluate(() => window.setResourceKey('C')); await count(4);
  await page.evaluate(() => window.setResourceKey('D')); await count(5);
  await page.evaluate(() => window.requests[3].reject(new Error('STALE C')));
  assert.deepEqual({ data: (await state()).data, error: (await state()).error }, { data: 'EMPTY', error: null });
  await page.evaluate(() => window.requests[4].resolve('D DATA'));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).data === 'D DATA');
  await page.evaluate(() => window.reloadResource()); await count(6);
  assert.equal((await state()).data, 'D DATA', 'reload preserves the current scope data');
  await page.evaluate(() => window.setResourceKey('E')); await count(7);
  await page.evaluate(() => window.setResourceKey('D')); await count(8);
  assert.equal((await state()).loading, true, 'revisiting a key starts a new request generation');
  assert.equal((await state()).data, 'EMPTY', 'revisiting must not resurrect the old scope result');
  await page.evaluate(() => window.requests[6].resolve('STALE E'));
  assert.equal((await state()).data, 'EMPTY');
  await page.evaluate(() => window.requests[7].resolve('NEW D'));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).data === 'NEW D');
  await page.evaluate(() => window.reloadResource()); await count(9);
  await page.evaluate(() => window.setResourceKey(null));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#state').textContent).loading === false);
  assert.equal((await state()).data, 'EMPTY');
  await page.evaluate(() => { window.unmountProbe(); window.requests[8].resolve('AFTER UNMOUNT'); });
  assert.deepEqual(errors, []);
  console.log('PASS resource key changes, stale success/error, reload, loader identity, disable and unmount in React/Chromium');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
