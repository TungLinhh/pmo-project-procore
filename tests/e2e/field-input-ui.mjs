import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI nhập liệu hiện trường (Pha 6): màn báo cáo ngày ở 390px, bốn bước, tự lưu
// nháp, và khoá sửa sau khi duyệt. Không có ô "% tự khai" — khối lượng gắn BOQ.
const s = await scratch({ prefix: 'field_ui', port: 3520, fixture: true });
const base = 'http://127.0.0.1:3520';
const result = { status: 'FAIL', pageErrors: [], apiFailures: [], writesOnLoad: [] };
const gate = { allowWrites: false };
let browser;

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const session = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(session.token, 'scratch admin login succeeds');
  const project = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists');

  // BOQ tổng hợp dựng bằng API trước khi mở trình duyệt (fixture không có BOQ v2).
  const boqCode = `FU-${Date.now()}`;
  const boqRes = await fetch(`${base}/api/projects/${project.id}/construction/boq-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ code: boqCode, description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 }),
  });
  assert.equal(boqRes.status, 201, `seed BOQ: ${boqRes.status}`);
  const boq = await boqRes.json();

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  page.on('pageerror', (error) => result.pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') result.pageErrors.push(`console: ${message.text()}`); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400) result.apiFailures.push(`${response.status()} ${response.url()}`); });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"scratch-only"}' });
    if (url.pathname === '/api/me/locale') return route.continue();
    if (gate.allowWrites) return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/field/daily-report?project=${project.id}`);
  await page.getByTestId('daily-create').waitFor();
  gate.allowWrites = true;

  // Bước 1: tạo báo cáo hôm nay.
  await page.getByTestId('daily-create').click();
  await page.getByTestId('field-step-work').waitFor();

  // Không tràn ngang ở 390px (màn hiện trường dùng ngoài nắng).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `form does not overflow 390px (overflow=${overflow})`);

  // Bước 3: hai dòng khối lượng gắn BOQ.
  const addWork = async (qty) => {
    await page.getByTestId('daily-work-boq').selectOption(String(boq.id));
    await page.getByTestId('daily-work-qty').fill(String(qty));
    await page.getByTestId('daily-work-add').click();
  };
  await addWork(40);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="daily-work-row"]').length === 1);
  await addWork(60);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="daily-work-row"]').length === 2);

  // Nhân lực qua API thủ công (không qua ingestor Excel): FieldHome phải thấy
  // tổng số người, và bộ đếm của báo cáo không được đứng ở 0.
  await page.getByTestId('daily-mp-role').fill('Thợ chính');
  await page.getByTestId('daily-mp-heads').fill('12');
  await page.getByTestId('daily-mp-add').click();
  await page.getByTestId('daily-manpower-list').waitFor();
  const reportId = (await s.db.query(
    'SELECT id FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1', [project.id],
  )).rows[0].id;
  {
    const stored = (await s.db.query('SELECT manpower_count FROM daily_reports WHERE id = $1', [reportId])).rows[0];
    assert.equal(Number(stored?.manpower_count), 1, `manpower_count updated after manual entry (got ${stored?.manpower_count})`);
  }

  // Ảnh hiện trường cho báo cáo hôm nay: màn /field/issue hiện ngày chụp.
  {
    const photo = new FormData();
    photo.append('photos', new Blob(['Synthetic field photo'], { type: 'image/png' }), 'hien-truong.png');
    const uploaded = await fetch(`${base}/api/daily-reports/${reportId}/photos`, {
      method: 'POST', headers: { Authorization: `Bearer ${session.token}` }, body: photo,
    });
    assert.equal(uploaded.status, 200, `seed photo: ${uploaded.status}`);
  }

  // Ergonomics ở 390px: mọi ô nhập ≥16px (Safari iOS không tự zoom) và mọi
  // nút/link chạm được ≥44px (công nhân đeo găng, đứng ngoài nắng).
  const mobileErgonomics = async (where) => {
    const bad = await page.evaluate(() => {
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden';
      };
      const name = (el) => (el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
      return [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]')]
        .filter(visible)
        // Toast là lớp phủ tạm thời dùng chung toàn app, không phải màn hiện trường.
        .filter((el) => !el.closest('[class*="toast"]'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return { tag: el.tagName.toLowerCase(), label: name(el), w: Math.round(r.width), h: Math.round(r.height), font: parseFloat(st.fontSize) };
        })
        .filter((x) => (['input', 'select', 'textarea'].includes(x.tag) ? x.font < 16 || x.h < 44 : x.h < 44 || x.w < 44));
    });
    assert.deepEqual(bad, [], `${where}: tap target ≥44px và ô nhập ≥16px: ${JSON.stringify(bad)}`);
  };
  await mobileErgonomics('field daily report 390px');

  // Bước 4: vật tư + an toàn.
  await page.getByTestId('daily-mat-name').fill('Xi măng PCB40');
  await page.getByTestId('daily-mat-unit').fill('bao');
  await page.getByTestId('daily-mat-qty').fill('20');
  await page.getByTestId('daily-mat-add').click();
  await page.getByTestId('daily-material-list').waitFor();

  await page.getByTestId('daily-safety-category').fill('PPE');
  await page.getByTestId('daily-safety-desc').fill('Nhắc công nhân đội mũ bảo hộ');
  await page.getByTestId('daily-safety-add').click();
  await page.getByTestId('daily-safety-list').waitFor();

  // Tự lưu nháp phần đầu báo cáo.
  await page.getByTestId('daily-weather').fill('Nắng sáng');
  await page.getByTestId('daily-save-state').waitFor();
  const savedText = await page.getByTestId('daily-save-state').textContent();
  assert.ok(savedText.includes('Đã lưu'), `draft auto-save reports saved (got "${savedText}")`);

  // Gõ ghi chú rồi bấm Trình NGAY (không chờ debounce): phải flush trước khi
  // đổi trạng thái, nếu không chữ vừa gõ mất và PATCH chạy sau submit → 409.
  const flushNote = `ghi chú ngay trước submit ${Date.now()}`;
  await page.getByTestId('daily-note-edit').fill(flushNote);
  await page.getByTestId('daily-submit').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="daily-status"]')?.textContent.includes('Đã trình'));
  await page.getByTestId('daily-approve').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="daily-status"]')?.textContent.includes('Đã duyệt'));
  await page.getByTestId('daily-locked').waitFor();
  assert.equal(await page.getByTestId('daily-submit').count(), 0, 'submit button gone after approval');

  // Tạo báo cáo trùng ngày không được nuốt weather/note vừa nhập mà không báo:
  // phải cảnh báo và mở báo cáo cũ, dữ liệu cũ giữ nguyên.
  await page.getByTestId('daily-new-report').click();
  await page.getByTestId('daily-note').waitFor();
  await page.getByLabel('Thời tiết (sáng/chiều)').fill('Mưa thử');
  await page.getByTestId('daily-note').fill('ghi chú không được ghi đè');
  await page.getByTestId('daily-create').click();
  await page.locator('.toast-error .toast-msg').filter({ hasText: 'đã tồn tại' }).waitFor();
  await page.getByTestId('daily-locked').waitFor();

  // Báo cáo đã duyệt (khoá sửa) mà vẫn có dòng khối lượng gắn BOQ: màn không
  // được nói "Dự án chưa có BOQ" — đó là lời khuyên cho báo cáo còn sửa được.
  await page.getByTestId('daily-work-list').waitFor();
  assert.equal(await page.getByText('Dự án chưa có BOQ').count(), 0,
    'locked report with BOQ lines does not claim the project has no BOQ');

  // Báo cáo đã khoá: mục không có dòng nào thì phải nói "Không ghi nhận". Bốn
  // tiêu đề trơ trọi (Vật tư/An toàn/Thông tin/Kiến nghị) trông như màn hỏng.
  for (const [listId, emptyId] of [
    ['daily-material-list', 'daily-material-empty'],
    ['daily-safety-list', 'daily-safety-empty'],
    ['daily-info-list', 'daily-info-empty'],
    ['daily-rec-list', 'daily-rec-empty'],
  ]) {
    const hasList = await page.getByTestId(listId).count();
    const hasEmpty = await page.getByTestId(emptyId).count();
    assert.equal(hasList + hasEmpty, 1,
      `locked report: ${listId} hoặc ${emptyId} phải có đúng một (list=${hasList}, empty=${hasEmpty})`);
  }

  // FieldHome: báo cáo gần đây phải hiện 12 nhân lực (không phải 0), bằng tiếng Việt.
  await page.goto(`${base}/field/home?project=${project.id}`);
  await page.locator('.field-list li').first().waitFor();
  await mobileErgonomics('field home 390px');
  const homeMeta = await page.locator('.field-list .meta').first().textContent();
  assert.ok(/12 nhân lực/.test(homeMeta), `FieldHome shows the 12-person manpower total (got "${homeMeta}")`);
  assert.ok(!/\bitems?\b|\bmanpower\b/.test(homeMeta), `FieldHome meta is Vietnamese, not raw English (got "${homeMeta}")`);
  // Nhãn trạng thái phải dịch: trước đây in thẳng mã nên chế độ VI hiện "APPROVED".
  const homeBadge = (await page.locator('.field-list li .badge').first().textContent())?.trim();
  assert.doesNotMatch(homeBadge, /^[A-Z_]+$/, `FieldHome status badge is translated, not a raw code (got "${homeBadge}")`);

  // /field/issue: ngày chụp ảnh phải là ngày đọc được, không phải ISO thô.
  await page.goto(`${base}/field/issue?project=${project.id}`);
  await page.getByText('hien-truong.png').waitFor();
  await mobileErgonomics('field issue 390px');
  const issueText = await page.locator('body').innerText();
  const rawIso = issueText.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/);
  assert.equal(rawIso, null, `field issue shows a readable date, not "${rawIso?.[0]}"`);

  // Mã trạng thái/mức độ thô (F2): bảng nhãn dùng chung đã có (`g.*`,
  // `mobile.*`, `data.status.*`) nên màn hiện trường phải dùng nó thay vì in mã
  // của API. Khẳng định bám DOM (`.field-list`), không bám nhãn hiển thị.
  // Gom lỗi thay vì assert ngay: một lượt chạy đỏ phải phơi ra MỌI màn hỏng,
  // không chỉ màn đầu tiên.
  const VIET = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
  const RAW_CODE = /(?<![A-Za-z])[A-Z][A-Z_]{2,}(?![A-Za-z])/g;
  const rawCodes = async (locator) => [...new Set((await locator.innerText()).match(RAW_CODE) || [])];
  const f2 = [];
  const f2check = (cond, msg) => { if (!cond) f2.push(msg); };
  const post = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify(body),
  });

  // Danh sách rỗng thì khẳng định "không có mã thô" luôn xanh một cách vô nghĩa:
  // dựng đúng một bản ghi thật qua API trước rồi khẳng định trên dòng đó.
  const issueSeed = await post('/api/issues', { project_id: project.id, title: 'Sự cố thử', body: 'Kiểm tra nhãn', severity: 'NORMAL' });
  assert.equal(issueSeed.status, 200, `seed issue: ${issueSeed.status}`);
  await page.goto(`${base}/field/issue?project=${project.id}`);
  const issueRow = page.locator('.field-list li').filter({ hasText: 'Sự cố thử' }).first();
  await issueRow.waitFor();
  const issueCodes = await rawCodes(issueRow);
  f2check(issueCodes.length === 0, `field issue row has raw API codes: ${issueCodes.join(',')}`);

  const mrSeed = await post(`/api/projects/${project.id}/procurement/material-requests`, {
    code: `MR-${Date.now()}`, lines: [{ material_code: 'XM-PCB40', name_vi: 'Xi măng', unit: 'bao', qty: 5 }],
  });
  assert.equal(mrSeed.status, 201, `seed material request: ${mrSeed.status}`);
  await page.goto(`${base}/field/material?project=${project.id}`);
  await page.locator('.field-list li').first().waitFor();
  const materialCodes = await rawCodes(page.locator('.field-list li').first());
  f2check(materialCodes.length === 0, `field material row has raw API codes: ${materialCodes.join(',')}`);

  // Review: badge trạng thái phải là chữ Việt ở chế độ VI.
  await page.goto(`${base}/field/review/${reportId}`);
  const reviewBadge = page.locator('.field-stat .badge').first();
  await reviewBadge.waitFor();
  const viBadge = (await reviewBadge.innerText()).trim();
  f2check(VIET.test(viBadge), `review status badge is not Vietnamese: "${viBadge}"`);
  f2check(!/^[A-Z_]+$/.test(viBadge), `review status badge is a raw code: "${viBadge}"`);
  // Màu badge phải theo trạng thái thật (báo cáo này APPROVED), không luôn DRAFT.
  const viBadgeClass = (await reviewBadge.getAttribute('class')) || '';
  f2check(/workflow-APPROVED/.test(viBadgeClass), `review badge has workflow-APPROVED (got "${viBadgeClass}")`);
  f2check(!/workflow-DRAFT/.test(viBadgeClass), `review badge is not styled DRAFT (got "${viBadgeClass}")`);

  // Review lỗi: tiếng Việt ở chế độ VI, và chuyển [VI|EN] ngay trên màn thì
  // thông điệp phải thành tiếng Anh (không còn câu Việt nào lẫn vào).
  // Id không hợp lệ (không phải số) để không sinh 404 giả trong `apiFailures`.
  await page.goto(`${base}/field/review/khong-phai-so`);
  const reviewAlert = page.locator('[role="alert"]').first();
  await reviewAlert.waitFor();
  const viAlert = (await reviewAlert.innerText()).trim();
  f2check(VIET.test(viAlert), `VI review error is not Vietnamese: "${viAlert}"`);
  await page.locator('.field-language-toggle').click();
  await page.waitForTimeout(150);
  const alertText = (await reviewAlert.innerText()).trim();
  f2check(!VIET.test(alertText), `EN review error still has Vietnamese: "${alertText}"`);

  // Tiêu đề tab là ngữ cảnh người dùng thấy ở mọi màn: đổi ngôn ngữ phải đổi theo.
  await page.goto(`${base}/field/daily-report?project=${project.id}`);
  await page.getByTestId('daily-form').waitFor();
  await page.locator('.field-language-toggle').click();
  await page.waitForTimeout(150);
  const titleEn = await page.title();
  assert.match(titleEn, /Project management/i, `EN tab title is translated (got "${titleEn}")`);
  assert.ok(!/[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i.test(titleEn),
    `EN tab title has no Vietnamese text (got "${titleEn}")`);

  assert.deepEqual(f2, [], `F2 raw status codes / untranslated field screens: ${f2.join(' | ')}`);

  // /login ở 390px: ô nhập không được <16px (iOS tự zoom) và nút ≥44px.
  await page.goto(`${base}/login`);
  await page.locator('.login-card').waitFor();
  await mobileErgonomics('login 390px');

  // Số liệu thật trong DB: khối lượng đã VERIFIED, báo cáo APPROVED.
  const status = (await s.db.query(
    'SELECT status, submitted_by, approved_by FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1', [project.id],
  )).rows[0];
  assert.equal(status?.status, 'APPROVED', 'report approved in database');
  assert(status?.submitted_by && status?.approved_by, 'submitter and approver recorded');
  const header = (await s.db.query(
    'SELECT weather_am, notes FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1', [project.id],
  )).rows[0];
  assert.equal(header?.notes, flushNote, 'note typed right before submit was flushed first');
  assert.equal(header?.weather_am, 'Nắng sáng', 'existing header data is not overwritten by the duplicate create');
  const items = (await s.db.query(
    `SELECT w.quantity, w.progress_entry_id, p.status
       FROM daily_work_items w JOIN progress_entries p ON p.id = w.progress_entry_id
      WHERE w.daily_report_id = (SELECT id FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1)
      ORDER BY w.id`, [project.id],
  )).rows;
  assert.equal(items.length, 2, 'two linked work items');
  assert(items.every((r) => r.status === 'VERIFIED'), `all linked entries VERIFIED: ${items.map((r) => r.status).join(',')}`);
  assert.equal(items.reduce((sum, r) => sum + Number(r.quantity), 0), 100, 'quantities saved');

  assert.deepEqual(result.apiFailures, [], `no API failures: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `page load performs no business writes: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step1', { recursive: true });
  writeFileSync('artifacts/ui/step1/field-input-ui.json', JSON.stringify(result, null, 2));
}
