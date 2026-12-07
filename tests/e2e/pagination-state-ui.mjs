import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

const root = new URL('../..', import.meta.url).pathname;
const temp = mkdtempSync(join(tmpdir(), 'pmo-pagination-ui-'));
let server, browser;
try {
  const entry = join(temp, 'probe.jsx');
  writeFileSync(entry, `
import React, {useState} from ${JSON.stringify(join(root, 'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(join(root, 'node_modules/react-dom/client.js'))};
import {usePagination,useServerPage} from ${JSON.stringify(join(root, 'frontend/src/hooks/usePagination.js'))};
function Probe(){
  const [length,setLength]=useState(100),[total,setTotal]=useState(100),[tick,setTick]=useState(0);
  const local=usePagination(Array.from({length},(_,i)=>i));
  const remote=useServerPage(total);
  window.pagination={setLength,setTotal,localPage:local.setPage,remotePage:remote.setPage,
    localSize:local.changePageSize,remoteSize:remote.changePageSize,rerender:()=>setTick(v=>v+1)};
  return <pre id="state">{JSON.stringify({tick,local:{page:local.page,visible:local.visible,total:local.total,pageSize:local.pageSize},
    remote:{page:remote.page,params:remote.params,total:remote.total,pageSize:remote.pageSize}})}</pre>;
}
createRoot(document.getElementById('root')).render(<Probe/>);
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
  const state = () => page.locator('#state').textContent().then(JSON.parse);
  const action = async (name,value) => {
    await page.evaluate(({name,value}) => window.pagination[name](value),{name,value});
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  await page.waitForFunction(() => !!window.pagination);
  await action('localPage',3);
  assert.equal((await state()).local.visible[0],50);
  await action('rerender');
  assert.equal((await state()).local.page,3,'new row array with same count keeps page');
  await action('setLength',10);
  assert.equal((await state()).local.page,1);
  await action('setLength',100);
  assert.equal((await state()).local.page,1,'returning to old count must not restore pre-filter page');
  await action('localPage',3); await action('localSize',50);
  assert.equal((await state()).local.page,1);
  assert.equal((await state()).local.visible.length,50);
  await action('remotePage',4);
  assert.equal((await state()).remote.params.offset,75);
  await action('setTotal',30);
  assert.equal((await state()).remote.page,2);
  await action('setTotal',100);
  assert.equal((await state()).remote.page,2,'a larger total must not restore the out-of-range page');
  await action('remoteSize',50);
  assert.equal((await state()).remote.params.offset,0);
  await action('setTotal',null); await action('remotePage',3);
  assert.equal((await state()).remote.page,3,'unknown total allows next-page requests');
  assert.equal((await state()).remote.params.offset,100);
  await action('setTotal',0);
  assert.equal((await state()).remote.page,1);
  assert.deepEqual(errors,[]);
  console.log('PASS client filter reset, same-count render, size changes, persistent server clamp and unknown totals in React/Chromium');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
