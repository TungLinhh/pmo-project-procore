// Material submittal — ĐÃ NGHỈ HƯU (Pha 9). Hồ sơ vật tư là `submittals` v2
// (`type = 'MATERIAL'`); dữ liệu cũ chuyển bằng `scripts/migrate-legacy-v2.mjs`.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { retiredRoute, projectPath } from '../lib/retired.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(retiredRoute(projectPath('submittals')));
export default router;
