// Vật tư (danh mục dẹt `materials`) — ĐÃ NGHỈ HƯU (Pha 9).
// Yêu cầu vật tư đi qua `/api/projects/:id/material-requests`, đặt hàng qua
// `/api/purchase-orders`, tồn kho đọc từ `/api/projects/:id/stock`.
// Dữ liệu cũ chuyển bằng `scripts/migrate-legacy-v2.mjs`.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { retiredRoute, projectPath } from '../lib/retired.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(retiredRoute(projectPath('material-requests')));
export default router;
