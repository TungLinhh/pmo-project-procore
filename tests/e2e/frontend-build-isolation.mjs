import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ port: 3595, prefix: 'frontend_build' });
const dist = mkdtempSync(join(tmpdir(), 'pmo-frontend-build-'));
const html = '<!doctype html><title>Scratch build regression</title><div id="root">owned build</div>';
try {
  writeFileSync(join(dist, 'index.html'), html);
  writeFileSync(join(dist, 'asset.js'), 'window.scratchBuild = true;');
  await s.start({ FRONTEND_DIST_DIR: dist, AI_JOB_WORKER_DISABLED: '1' });
  for (const route of ['/', '/hq/quality']) {
    const response = await fetch(`${s.base}${route}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), html, `${route} must serve the selected build`);
  }
  assert.equal(await (await fetch(`${s.base}/asset.js`)).text(), 'window.scratchBuild = true;');
  const login = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const { token } = await login.json();
  assert.ok(token);
  const missingApi = await fetch(`${s.base}/api/does-not-exist`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(missingApi.status, 404);
  assert.match(missingApi.headers.get('content-type'), /json/);
  if (process.env.FRONTEND_DIST_DIR) {
    const builtHtml = readFileSync(join(process.env.FRONTEND_DIST_DIR, 'index.html'), 'utf8');
    const response = await fetch(process.env.BASE_URL);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), builtHtml, 'harness must serve the frontend it just built');
  }
  console.log('PASS selected static assets, SPA fallback, API 404 and harness build isolation');
} finally {
  await s.close();
  rmSync(dist, { recursive: true, force: true });
}
