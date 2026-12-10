import '../tools/require-test-target.mjs';
// Notification prefs + mã hoá cột zalo_user_id (cùng lớp N6: lỗi phải dừng ở
// biên 4xx, không biến thành 500 ở lần đọc sau).
//
// Vì sao (b) là hành vi đúng: endpoint đọc zalo_user_id của chủ sở hữu là
// GET /api/me/notification-prefs (GET /api/me không có trường này). Ciphertext
// hỏng — bị cắt, sai khoá, rác — là dữ liệu không còn đọc được. Trả null:
//  - không 500: một dòng hỏng không được làm sập cả màn đọc;
//  - không rò ciphertext/chuỗi rác: đó không phải zalo id;
//  - không tự ghi đè: dữ liệu chỉ đổi qua PUT, nơi đã kiểm round-trip.
// Giá trị hỏng được nạp thẳng bằng SQL vì API (sau khi sửa) từ chối nó từ đầu.
//
// User rác tự tạo (copy hash admin123), dọn bằng lib-cleanup khi thoát.
import { api, loginAs, J, psql, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const stamp = Date.now();
const email = `notify-crypto-${stamp}@hbg.com`;
const zaloId = `zalo-owner-${stamp}`;
// Hình dạng hợp lệ (prefix + base64 đủ dài cho iv12+tag16) nhưng không giải mã
// được: dec() ném ở auth tag. Đây là ciphertext hỏng thật, không phải chuỗi lạ.
const corrupt = 'enc:v1:' + 'A'.repeat(44);

const uid = Number(psql(`INSERT INTO users (tenant_id, email, name, role, password_hash)
  SELECT tenant_id, '${email}', 'Notify Crypto', 'site', password_hash FROM users WHERE email = 'admin@hbg.com'
  RETURNING id`));
if (!uid) { console.log('FAIL — seed user'); process.exit(1); }
cleanupRowsOnExit([
  ['audit_log', `user_id = ${uid}`],
  ['users', `id = ${uid}`],
], { label: 'notification-prefs-crypto' });

const token = await loginAs(email);
if (!token) { console.log('FAIL — login user rác'); process.exit(1); }
const H = { Authorization: `Bearer ${token}` };

// (a) Ghi hợp lệ -> đọc lại đúng chuỗi.
const put = await api('/api/me/notification-prefs', {
  method: 'PUT',
  ...J(token, { notify_email: true, notify_zalo: true, zalo_user_id: zaloId }),
});
ok(put.status === 200, `PUT hợp lệ -> 200 (got ${put.status})`);
const got = await api('/api/me/notification-prefs', { headers: H });
ok(got.status === 200 && got.data?.zalo_user_id === zaloId,
  `GET trả đúng chuỗi đã ghi (status=${got.status}, value=${JSON.stringify(got.data?.zalo_user_id)})`);
const me = await api('/api/me', { headers: H });
ok(me.status === 200, `GET /api/me 2xx (got ${me.status})`);

// (b) Ciphertext hỏng trong DB -> đọc 2xx, null, không rò rác.
psql(`UPDATE users SET zalo_user_id = '${corrupt}' WHERE id = ${uid}`);
const gotBad = await api('/api/me/notification-prefs', { headers: H });
const leaked = JSON.stringify(gotBad.data ?? {}).includes('enc:v1:') || JSON.stringify(gotBad.data ?? {}).includes('AAAA');
ok(gotBad.status === 200 && gotBad.data?.zalo_user_id === null && !leaked,
  `ciphertext hỏng -> 2xx + null, không rò (status=${gotBad.status}, value=${JSON.stringify(gotBad.data?.zalo_user_id)}, leaked=${leaked})`);
const meBad = await api('/api/me', { headers: H });
ok(meBad.status === 200, `GET /api/me vẫn 2xx khi ciphertext hỏng (got ${meBad.status})`);

// (c) PUT ciphertext hỏng -> 422 tại biên, không ghi.
const putBad = await api('/api/me/notification-prefs', {
  method: 'PUT',
  ...J(token, { zalo_user_id: corrupt }),
});
ok(putBad.status === 422 && putBad.data?.code === 'ZALO_ID_ROUNDTRIP_FAILED',
  `PUT ciphertext hỏng -> 422 ZALO_ID_ROUNDTRIP_FAILED (status=${putBad.status}, code=${putBad.data?.code})`);
const rawAfterReject = psql(`SELECT zalo_user_id FROM users WHERE id = ${uid}`);
ok(rawAfterReject === corrupt, `PUT bị từ chối không ghi đè dữ liệu (db=${rawAfterReject.slice(0, 12)}…)`);

// (d) Giữ hành vi xoá trống: '' -> NULL.
const putEmpty = await api('/api/me/notification-prefs', {
  method: 'PUT',
  ...J(token, { notify_email: false, notify_zalo: false, zalo_user_id: '' }),
});
const cleared = psql(`SELECT zalo_user_id IS NULL FROM users WHERE id = ${uid}`);
ok(putEmpty.status === 200 && cleared === 't',
  `zalo_user_id '' -> NULL (status=${putEmpty.status}, db-is-null=${cleared})`);
const gotEmpty = await api('/api/me/notification-prefs', { headers: H });
ok(gotEmpty.status === 200 && gotEmpty.data?.zalo_user_id === null,
  `GET sau khi xoá trả null (value=${JSON.stringify(gotEmpty.data?.zalo_user_id)})`);

summary();
