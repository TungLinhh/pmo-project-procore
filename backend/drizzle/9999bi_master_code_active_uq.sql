-- Quyet dinh solo 2026-10-11 (DATA_DECISIONS_REQUIRED muc 12, phuong an C):
-- ma danh muc duy nhat trong pham vi ban ghi dang dung.
-- Partial index: trung ma van duoc neu ban ghi cu da an (INACTIVE/CLOSED/MERGED)
-- nen lich su hop dong/bao cao con tra cuu duoc, dong thoi tra cuu ma dang dung
-- chac chan mot ket qua. Ma rong/NULL khong nam trong rang buoc.
-- DB hien tai sach (0 trung lap), index tao thang khong can dedup.
CREATE UNIQUE INDEX IF NOT EXISTS vendors_code_active_uq ON vendors (tenant_id, code) WHERE status = 'ACTIVE' AND code IS NOT NULL AND code <> '';
CREATE UNIQUE INDEX IF NOT EXISTS workers_code_active_uq ON workers (tenant_id, code) WHERE status = 'ACTIVE' AND code IS NOT NULL AND code <> '';
CREATE UNIQUE INDEX IF NOT EXISTS teams_code_active_uq ON teams (tenant_id, code) WHERE status = 'ACTIVE' AND code IS NOT NULL AND code <> '';
CREATE UNIQUE INDEX IF NOT EXISTS cost_codes_code_active_uq ON cost_codes (tenant_id, code) WHERE status = 'ACTIVE' AND code IS NOT NULL AND code <> '';
CREATE UNIQUE INDEX IF NOT EXISTS resources_code_active_uq ON resources (tenant_id, code) WHERE status = 'ACTIVE' AND code IS NOT NULL AND code <> '';
