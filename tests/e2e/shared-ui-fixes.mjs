import '../tools/require-test-target.mjs';
// Regression browser test for the shared UI fixes in round 3 (7.10, 7.11, 5.9):
//   - TablePagination keeps the page-size selector on a single page
//   - UploadWizard: network error leaves rows in `error` (never `uploading`),
//     picking the same file again works, zone resets when the project changes
//   - NotificationCenter: total comes from X-Total-Count, page counts are page-only
//   - BellDropdown: reads the server total instead of assuming the page is all
//   - Toast / CompressPanel / PillarControlPanel labels go through i18n
//   - nested confirm() calls queue instead of overwriting each other
//   - BimLibrary: picking the same file again fires onChange
//
// Mounts the real components in a probe bundle (same approach as
// pagination-state-ui.mjs) so every assertion is a DOM assertion in Chromium.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

const root = new URL('../..', import.meta.url).pathname;
const temp = mkdtempSync(join(tmpdir(), 'pmo-shared-ui-'));
let server, browser;
try {
  const entry = join(temp, 'probe.jsx');
  // Bootstrap tách khỏi app: `window.React` phải có TRƯỚC khi module component
  // được đánh giá. Một số component (icons.jsx) gọi React.createElement ngay ở
  // cấp module, mà import tĩnh được đánh giá trước mọi câu lệnh trong file.
  writeFileSync(entry, `
import React from ${JSON.stringify(join(root, 'node_modules/react/index.js'))};
window.React = React;
import('./app.jsx');
`);
  writeFileSync(join(temp, 'app.jsx'), `
import React, {useMemo, useState} from ${JSON.stringify(join(root, 'node_modules/react/index.js'))};
import {createRoot} from ${JSON.stringify(join(root, 'node_modules/react-dom/client.js'))};
import {MemoryRouter} from ${JSON.stringify(join(root, 'node_modules/react-router-dom/dist/index.mjs'))};
import {usePagination} from ${JSON.stringify(join(root, 'frontend/src/hooks/usePagination.js'))};
import {setLang, getLang} from ${JSON.stringify(join(root, 'frontend/src/i18n/index.js'))};
import TablePagination from ${JSON.stringify(join(root, 'frontend/src/components/TablePagination.jsx'))};
import ToastContainer from ${JSON.stringify(join(root, 'frontend/src/components/Toast.jsx'))};
import {ConfirmProvider} from ${JSON.stringify(join(root, 'frontend/src/components/Confirm.jsx'))};
import {useConfirm} from ${JSON.stringify(join(root, 'frontend/src/components/confirm-context.js'))};
import UploadWizard from ${JSON.stringify(join(root, 'frontend/src/components/UploadWizard.jsx'))};
import BellDropdown from ${JSON.stringify(join(root, 'frontend/src/components/BellDropdown.jsx'))};
import NotificationCenter from ${JSON.stringify(join(root, 'frontend/src/hq/NotificationCenter.jsx'))};
import BimLibrary from ${JSON.stringify(join(root, 'frontend/src/hq/BimLibrary.jsx'))};
import CompressPanel from ${JSON.stringify(join(root, 'frontend/src/components/CompressPanel.jsx'))};
import PillarControlPanel from ${JSON.stringify(join(root, 'frontend/src/components/PillarControlPanel.jsx'))};

function PagerView() {
  const rows = useMemo(() => Array.from({length: 30}, (_, i) => i), []);
  const p = usePagination(rows, {initialSize: 50});
  return (<div>
    <div data-testid="pager-visible">{p.visible.length}</div>
    <div data-testid="pager-pages">{p.pageCount}</div>
    <TablePagination page={p.page} pageCount={p.pageCount} total={p.total} pageSize={p.pageSize}
      onPageChange={p.setPage} onPageSizeChange={p.changePageSize} unitKey="unit.item" />
    <div id="pager-bare">
      <TablePagination page={1} pageCount={1} total={3} pageSize={25} onPageChange={() => {}} unitKey="unit.item" />
    </div>
  </div>);
}

function UploadView() {
  const [open, setOpen] = useState(true);
  return (<div>
    <UploadWizard open={open} onClose={() => setOpen(false)} />
    <ToastContainer />
  </div>);
}

function ConfirmView() {
  const confirm = useConfirm();
  const [log, setLog] = useState('');
  async function openTwo() {
    const a = confirm({title: 'Hop A', message: 'Noi dung A', confirmText: 'OK A'});
    const b = confirm({title: 'Hop B', message: 'Noi dung B', confirmText: 'OK B'});
    const [ra, rb] = await Promise.all([a, b]);
    setLog('resolved:' + ra + ':' + rb);
  }
  return (<div>
    <button data-testid="confirm-open-two" onClick={openTwo}>open</button>
    <pre data-testid="confirm-log">{log}</pre>
  </div>);
}

function App() {
  const [view, setView] = useState('pager');
  return (<MemoryRouter>
    <div>
      {['pager', 'upload', 'confirm', 'notifications', 'bell', 'bim', 'compress', 'pillar'].map(v => (
        <button key={v} data-testid={'view-' + v} onClick={() => setView(v)}>{v}</button>
      ))}
      <button data-testid="lang-toggle" onClick={() => setLang(getLang() === 'vi' ? 'en' : 'vi')}>lang</button>
    </div>
    {view === 'pager' && <PagerView />}
    {view === 'upload' && <UploadView />}
    {view === 'confirm' && <ConfirmView />}
    {view === 'notifications' && <NotificationCenter />}
    {view === 'bell' && <BellDropdown />}
    {view === 'bim' && <BimLibrary />}
    {view === 'compress' && <CompressPanel projectId={1} />}
    {view === 'pillar' && <PillarControlPanel projectId={1} projectCode="P1" />}
  </MemoryRouter>);
}

createRoot(document.getElementById('root')).render(<ConfirmProvider><App /></ConfirmProvider>);
`);
  await build({
    configFile: false, logLevel: 'error', root,
    build: { outDir: join(temp, 'dist'), emptyOutDir: true, rollupOptions: { input: entry, output: { entryFileNames: 'app.js', codeSplitting: false } } },
    esbuild: { jsx: 'transform' },
  });
  server = createServer((req, res) => {
    if (req.url === '/app.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(readFileSync(join(temp, 'dist/app.js')));
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<div id="root"></div><script type="module" src="/app.js"></script>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const consoleErrors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('pmo_lang', 'vi');
    // Realtime không phải thứ bài này đo; EventSource thật sẽ nối vào probe server.
    try { delete window.EventSource; } catch { /* giữ nguyên */ }
  });

  const notifications = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    title: `Thông báo ${i + 1}`,
    body: '',
    severity: i < 10 ? 'critical' : i < 15 ? 'warning' : 'info',
    read_at: i % 2 === 0 ? null : '2026-01-01T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z',
    resource_type: null,
    resource_id: null,
  }));
  let uploadShouldFail = true;
  const unhandled = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const json = (body, headers = {}) => route.fulfill({
      status: 200, contentType: 'application/json', headers, body: JSON.stringify(body),
    });
    if (method === 'POST' && path === '/api/upload') {
      return uploadShouldFail ? route.abort('failed') : json({ upload_id: 900 });
    }
    if (path === '/api/notifications') return json(notifications, { 'X-Total-Count': '120' });
    if (path === '/api/me/entitlements') return json({ features: ['bim-library', 'pillar-sim'] });
    if (path === '/api/projects') return json([
      { id: 1, code: 'P1', name_vi: 'Dự án 1', end_date: '2026-12-31' },
      { id: 2, code: 'P2', name_vi: 'Dự án 2' },
    ]);
    if (path === '/api/projects/1/zones') return json([{ id: 11, code: 'ZA', name_vi: 'Khu A' }]);
    if (path === '/api/projects/2/zones') return json([{ id: 22, code: 'ZB', name_vi: 'Khu B' }]);
    if (path === '/api/projects/1/schedule-links') return json([]);
    if (path === '/api/projects/1/schedule-scenarios') return json([]);
    if (path === '/api/projects/1/pillar-scenarios') return json([]);
    if (path.startsWith('/api/projects/1/construction-schedule')) return json({ rows: [] });
    if (path === '/api/projects/1/bim-models') return json([], { 'X-Total-Count': '0' });
    if (path === '/api/upload/doc-types') return json([]);
    if (path === '/api/upload/900/profile') return json({ sheets: [], suggested_doc_type: null });
    if (path === '/api/projects/1/construction/activities') return json([]);
    if (path === '/api/stream/ticket') return json({ ticket: 'probe' });
    unhandled.push(`${method} ${path}`);
    return json({});
  });

  const ensureLang = async (lang) => {
    const current = await page.evaluate(() => localStorage.getItem('pmo_lang'));
    if (current !== lang) await page.getByTestId('lang-toggle').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('pmo_lang')), lang);
  };
  const file = (name) => ({ name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('PK probe') });

  await page.goto(base);
  await page.getByTestId('pager-visible').waitFor().catch((e) => {
    throw new Error(`${e.message} | page errors: ${errors.join(' | ') || '(none)'}`);
  });

  // 1. TablePagination: một trang vẫn giữ bộ chọn cỡ trang + phần đếm, chỉ ẩn nút.
  assert.equal(await page.getByTestId('pager-visible').innerText(), '30');
  assert.equal(await page.getByTestId('pager-pages').innerText(), '1');
  assert.equal(await page.getByTestId('table-page-size').count(), 1, 'single page keeps the page-size selector');
  assert.equal(await page.getByTestId('table-pagination-prev').count(), 0, 'single page hides prev');
  assert.equal(await page.getByTestId('table-pagination-next').count(), 0, 'single page hides next');
  assert.equal(await page.getByTestId('table-page-count').count(), 0, 'single page does not render "1/1"');
  assert.equal(await page.locator('#pager-bare .table-pagination').count(), 0, 'nothing to paginate and no size selector stays hidden');
  await page.getByTestId('table-page-size').selectOption('25');
  assert.equal(await page.getByTestId('pager-visible').innerText(), '25', 'changing page size changes the visible row count');
  assert.equal(await page.getByTestId('pager-pages').innerText(), '2');
  assert.equal(await page.getByTestId('table-pagination-next').count(), 1);

  // 2. UploadWizard.
  await page.getByTestId('view-upload').click();
  await page.getByTestId('wizard-file-input').waitFor({ state: 'attached' });
  await page.getByTestId('wizard-file-input').setInputFiles(file('a.xlsx'));
  assert.match(await page.locator('.wizard-file-name').innerText(), /a\.xlsx/);
  assert.equal(await page.getByTestId('wizard-file-input').inputValue(), '', 'file input is cleared so the same file can be picked again');
  await page.getByTestId('wizard-file-input').setInputFiles(file('a.xlsx'));
  assert.match(await page.locator('.wizard-file-name').innerText(), /a\.xlsx/, 'picking the same file again still runs the handler');

  uploadShouldFail = true;
  await page.getByTestId('wizard-upload').click();
  await page.getByTestId('toast').waitFor();
  assert.match(await page.getByTestId('toast').innerText(), /Upload lỗi/, 'network error is reported to the user');
  assert.equal(await page.getByTestId('wizard-upload').innerText(), 'Tải lên →', 'uploading state is cleared after the error');
  assert.equal(await page.getByTestId('wizard-upload').isEnabled(), true);

  // Bulk: a failed request must end in `error`, never stay `uploading`.
  await page.getByTestId('upload-bulk-mode').click();
  await page.getByTestId('bulk-file-input').setInputFiles([file('b1.xlsx'), file('b2.xlsx')]);
  await page.getByTestId('bulk-stage').click();
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('[data-testid="bulk-file-row"]')];
    return rows.length === 2 && rows.every(r => r.dataset.state === 'error');
  });
  assert.equal(await page.locator('[data-testid="bulk-file-row"][data-state="uploading"]').count(), 0, 'failed bulk uploads never stay uploading');
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="bulk-stage"]');
    return b && !b.disabled;
  });
  assert.equal(await page.getByTestId('bulk-stage').isEnabled(), true, 'stage is re-enabled for rows that still have their File');

  // Back to one file, upload succeeds, then the zone must belong to the project.
  await page.getByTestId('upload-single-mode').click();
  uploadShouldFail = false;
  await page.getByTestId('wizard-upload').click();
  await page.getByTestId('wizard-project-select').waitFor();
  await page.getByTestId('wizard-project-select').selectOption('1');
  await page.waitForFunction(() => document.querySelector('[data-testid="wizard-zone-select"] option[value="11"]'));
  await page.getByTestId('wizard-zone-select').selectOption('11');
  assert.equal(await page.getByTestId('wizard-zone-select').inputValue(), '11');
  await page.getByTestId('wizard-project-select').selectOption('2');
  await page.waitForFunction(() => document.querySelector('[data-testid="wizard-zone-select"] option[value="22"]'));
  assert.equal(await page.getByTestId('wizard-zone-select').inputValue(), '', 'changing project clears the zone from the previous project');

  // i18n: a label from the wizard must change language (no module-level freeze).
  await ensureLang('vi');
  assert.equal(await page.locator('.wizard-field label').first().innerText(), 'Dự án *');
  await page.getByTestId('lang-toggle').click();
  assert.equal(await page.locator('.wizard-field label').first().innerText(), 'Project *', 'wizard labels re-render on language change');

  // 3. Nested confirm(): queue, never two dialogs.
  await page.getByTestId('view-confirm').click();
  await page.getByTestId('confirm-open-two').click();
  await page.locator('[role=dialog]').waitFor();
  assert.equal(await page.locator('[role=dialog]').count(), 1, 'only one confirm is open at a time');
  assert.match(await page.locator('[role=dialog]').innerText(), /Hop A/);
  await page.getByTestId('confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.textContent.includes('Hop B'));
  assert.equal(await page.locator('[role=dialog]').count(), 1, 'the queued confirm replaces the first, not stacks on it');
  await page.getByTestId('confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="confirm-log"]')?.textContent.includes('resolved:true:true'));

  // 4. NotificationCenter: total from X-Total-Count, counts are page-scoped.
  await ensureLang('vi');
  await page.getByTestId('view-notifications').click();
  await page.getByTestId('notification-row').first().waitFor();
  assert.equal(await page.getByTestId('notification-row').count(), 50);
  assert.equal(await page.getByTestId('notification-total').innerText(), '120', 'total comes from X-Total-Count');
  assert.equal(await page.getByTestId('notification-page-critical').innerText(), '10', 'critical count is this page only');
  assert.equal(await page.getByTestId('notification-page-info').innerText(), '35', 'info count is not total - critical - warning');
  assert.match(await page.locator('[data-testid="notification-filter"] option[value="all"]').innerText(), /120/);

  // 5. BellDropdown reads the total and says how much is shown.
  await page.getByTestId('view-bell').click();
  await page.locator('.bell-wrap .field-icon-btn').click();
  await page.getByTestId('bell-shown-total').waitFor();
  assert.equal(await page.getByTestId('bell-shown-total').innerText(), 'Đang hiện 50/120', 'bell shows page/total instead of pretending 50 is all');

  // 6. BimLibrary: same-file reselect.
  await page.getByTestId('view-bim').click();
  await page.getByTestId('bim-file-input').waitFor({ state: 'attached' });
  await page.getByTestId('bim-file-input').setInputFiles({ name: 'model.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from('ISO') });
  assert.match(await page.getByTestId('bim-file-label').innerText(), /model\.ifc/);
  assert.equal(await page.getByTestId('bim-file-input').inputValue(), '', 'bim file input resets so the same file can be picked again');

  // 7. CompressPanel / PillarControlPanel i18n is evaluated at render time.
  await ensureLang('vi');
  await page.getByTestId('view-compress').click();
  await page.getByTestId('schedule-tools').waitFor();
  await page.locator('[data-testid="schedule-tools"] summary').click();
  await page.getByTestId('compress-add-link').waitFor();
  assert.equal(await page.getByTestId('compress-add-link').innerText(), '+ Liên kết');
  await page.getByTestId('lang-toggle').click();
  assert.equal(await page.getByTestId('compress-add-link').innerText(), '+ Link', 'compress panel label re-renders on language change');

  await ensureLang('vi');
  await page.getByTestId('view-pillar').click();
  await page.locator('input[type=number]').first().waitFor();
  await page.locator('input[type=number]').first().fill('0');
  await page.waitForFunction(() => document.body.textContent.includes('Số ngày gia hạn trong 1..365'));
  await page.getByTestId('lang-toggle').click();
  await page.waitForFunction(() => document.body.textContent.includes('Extension days must be within 1..365'));

  assert.deepEqual(errors, [], 'probe renders without browser errors');
  // Ba request upload bị abort có chủ đích để mô phỏng lỗi mạng; Chromium ghi
  // mỗi lần một dòng console. Chỉ chấp nhận đúng dòng đó, không nuốt lỗi khác.
  assert.ok(consoleErrors.every(m => /Failed to load resource: net::ERR_FAILED/.test(m)),
    `unexpected console errors: ${consoleErrors.join(' | ')}`);
  assert.deepEqual(unhandled, [], `no unhandled API request: ${unhandled.join(' | ')}`);
  console.log('PASS shared UI fixes: pagination keeps size selector; upload errors never stick at uploading; same-file reselect; zone reset; notification total vs page counts; bell total; nested confirm queue; BIM reselect; i18n re-render');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
