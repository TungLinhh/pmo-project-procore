// Shop drawing — ĐÃ NGHỈ HƯU (Pha 9). Dữ liệu chuyển sang `submittals` v2 bằng
// `scripts/migrate-legacy-v2.mjs`; mọi thao tác đi qua /api/submittals.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { retiredRoute, projectPath } from '../lib/retired.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(retiredRoute(projectPath('submittals')));
export default router;
