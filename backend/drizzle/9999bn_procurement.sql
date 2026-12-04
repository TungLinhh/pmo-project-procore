-- Mua hàng & kho: yêu cầu vật tư → đơn đặt hàng → biên nhận → tồn kho.
--
-- Thay mô hình dẹt `materials.request_date_1..4` / `delivery_date_1..4`: mỗi đợt
-- yêu cầu và mỗi đợt giao là một dòng riêng, không giới hạn 4. Tồn kho là tổng
-- giao dịch, không phải một cột `progress_pct` ai đó gõ tay.
--
-- Luồng:
--   material_requests (MR, site đề nghị)
--     → purchase_orders (PO, procurement đặt NCC)
--       → goods_receipts (GRN, kho nhận)
--         → inventory_transactions (nhập/xuất/điều chỉnh)
--
-- Bất biến:
--   - Mã MR/PO/GRN unique trong dự án.
--   - Dòng con phải cùng tenant + dự án với chứng từ cha (trigger).
--   - `qty > 0`; `qty_received >= 0`; `qty_delta <> 0`.
--   - GRN đã POSTED mới sinh giao dịch kho; VOIDED sinh giao dịch đảo.

CREATE TABLE warehouses (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer REFERENCES projects(id),
  code varchar(50) NOT NULL,
  name_vi text NOT NULL,
  type text NOT NULL DEFAULT 'SITE' CHECK (type IN ('CENTRAL','SITE','SUB')),
  active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE INDEX warehouses_project ON warehouses (tenant_id, project_id, id);

CREATE TABLE material_requests (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  zone_id integer REFERENCES zones(id),
  code varchar(100) NOT NULL,
  requested_by integer REFERENCES users(id),
  need_date date,
  priority text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','URGENT')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','ORDERED','CLOSED','CANCELLED')),
  note text,
  approved_by integer REFERENCES users(id),
  approved_at timestamptz,
  rejected_by integer REFERENCES users(id),
  rejected_at timestamptz,
  rejection_reason text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX material_requests_project_status ON material_requests (tenant_id, project_id, status, need_date, id DESC);
CREATE INDEX material_requests_zone ON material_requests (zone_id) WHERE zone_id IS NOT NULL;

CREATE TABLE material_request_lines (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  material_request_id integer NOT NULL REFERENCES material_requests(id) ON DELETE CASCADE,
  boq_item_id integer REFERENCES boq_items(id) ON DELETE SET NULL,
  material_code varchar(100) NOT NULL,
  name_vi text NOT NULL,
  unit varchar(20),
  qty numeric(18,4) NOT NULL CHECK (qty > 0),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX material_request_lines_mr ON material_request_lines (material_request_id, id);
CREATE INDEX material_request_lines_boq ON material_request_lines (boq_item_id) WHERE boq_item_id IS NOT NULL;

CREATE TABLE purchase_orders (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  vendor_id integer NOT NULL REFERENCES vendors(id),
  material_request_id integer REFERENCES material_requests(id) ON DELETE SET NULL,
  code varchar(100) NOT NULL,
  order_date date NOT NULL DEFAULT CURRENT_DATE,
  expected_date date,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','PARTIALLY_RECEIVED','RECEIVED','CLOSED','CANCELLED')),
  currency varchar(3) NOT NULL DEFAULT 'VND',
  note text,
  issued_by integer REFERENCES users(id),
  issued_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code),
  CHECK (expected_date IS NULL OR expected_date >= order_date)
);
CREATE INDEX purchase_orders_project_status ON purchase_orders (tenant_id, project_id, status, expected_date, id DESC);
CREATE INDEX purchase_orders_vendor ON purchase_orders (vendor_id, status);

CREATE TABLE purchase_order_lines (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  purchase_order_id integer NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  material_request_line_id integer REFERENCES material_request_lines(id) ON DELETE SET NULL,
  material_code varchar(100) NOT NULL,
  name_vi text NOT NULL,
  unit varchar(20),
  qty numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(18,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_order_lines_po ON purchase_order_lines (purchase_order_id, id);
CREATE INDEX purchase_order_lines_mr_line ON purchase_order_lines (material_request_line_id) WHERE material_request_line_id IS NOT NULL;

CREATE TABLE goods_receipts (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  purchase_order_id integer NOT NULL REFERENCES purchase_orders(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  code varchar(100) NOT NULL,
  received_date date NOT NULL DEFAULT CURRENT_DATE,
  received_by integer REFERENCES users(id),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','POSTED','VOIDED')),
  note text,
  posted_by integer REFERENCES users(id),
  posted_at timestamptz,
  voided_by integer REFERENCES users(id),
  voided_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX goods_receipts_project_status ON goods_receipts (tenant_id, project_id, status, received_date DESC, id DESC);
CREATE INDEX goods_receipts_po ON goods_receipts (purchase_order_id, status);

CREATE TABLE goods_receipt_lines (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  goods_receipt_id integer NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  purchase_order_line_id integer NOT NULL REFERENCES purchase_order_lines(id),
  qty_received numeric(18,4) NOT NULL CHECK (qty_received >= 0),
  qty_rejected numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_rejected >= 0),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_received + qty_rejected > 0)
);
CREATE INDEX goods_receipt_lines_grn ON goods_receipt_lines (goods_receipt_id, id);
CREATE INDEX goods_receipt_lines_po_line ON goods_receipt_lines (purchase_order_line_id);

CREATE TABLE inventory_transactions (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  material_code varchar(100) NOT NULL,
  name_vi text,
  unit varchar(20),
  txn_type text NOT NULL CHECK (txn_type IN ('RECEIPT','ISSUE','TRANSFER','ADJUSTMENT')),
  qty_delta numeric(18,4) NOT NULL CHECK (qty_delta <> 0),
  unit_cost numeric(18,2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  ref_type text,
  ref_id integer,
  txn_date date NOT NULL DEFAULT CURRENT_DATE,
  note text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_transactions_stock ON inventory_transactions (tenant_id, project_id, warehouse_id, material_code, txn_date, id);
CREATE INDEX inventory_transactions_ref ON inventory_transactions (ref_type, ref_id) WHERE ref_type IS NOT NULL;

-- Tồn kho là tổng giao dịch. `security_invoker` để RLS của bảng gốc vẫn có hiệu lực.
CREATE VIEW stock_balances WITH (security_invoker = true) AS
SELECT tenant_id,
       project_id,
       warehouse_id,
       material_code,
       MIN(name_vi) AS name_vi,
       MIN(unit) AS unit,
       SUM(qty_delta) AS qty,
       MAX(txn_date) AS last_txn_date
  FROM inventory_transactions
 GROUP BY tenant_id, project_id, warehouse_id, material_code;

-- RLS theo cùng mẫu `app_tenant_unset() OR tenant_id = app_current_tenant()`.
ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON warehouses
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE material_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON material_requests
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE material_request_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_request_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON material_request_lines
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON purchase_orders
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE purchase_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON purchase_order_lines
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE goods_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE goods_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON goods_receipts
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE goods_receipt_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE goods_receipt_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON goods_receipt_lines
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE inventory_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON inventory_transactions
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Chặn dòng con lệch tenant/dự án với chứng từ cha.
CREATE FUNCTION procurement_mr_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM material_requests WHERE id = NEW.material_request_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'material request line does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON material_request_lines
  FOR EACH ROW EXECUTE FUNCTION procurement_mr_line_guard();

CREATE FUNCTION procurement_po_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM purchase_orders WHERE id = NEW.purchase_order_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'purchase order line does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION procurement_po_line_guard();

CREATE FUNCTION procurement_grn_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE po_project integer; po_tenant integer; wh_tenant integer; wh_project integer;
BEGIN
  SELECT project_id, tenant_id INTO po_project, po_tenant FROM purchase_orders WHERE id = NEW.purchase_order_id;
  IF po_project IS NULL OR po_project <> NEW.project_id OR po_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'goods receipt does not match its purchase order project/tenant';
  END IF;
  SELECT tenant_id, project_id INTO wh_tenant, wh_project FROM warehouses WHERE id = NEW.warehouse_id;
  IF wh_tenant IS NULL OR wh_tenant <> NEW.tenant_id
     OR (wh_project IS NOT NULL AND wh_project <> NEW.project_id) THEN
    RAISE EXCEPTION 'warehouse does not belong to this project/tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_guard BEFORE INSERT OR UPDATE ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION procurement_grn_guard();

CREATE FUNCTION procurement_grn_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; h_project integer; po_project integer;
BEGIN
  SELECT tenant_id, project_id INTO h_tenant, h_project
    FROM goods_receipts WHERE id = NEW.goods_receipt_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'goods receipt line does not match its header tenant';
  END IF;
  SELECT p.project_id INTO po_project
    FROM purchase_order_lines l JOIN purchase_orders p ON p.id = l.purchase_order_id
   WHERE l.id = NEW.purchase_order_line_id;
  IF po_project IS NULL OR po_project <> h_project THEN
    RAISE EXCEPTION 'purchase order line does not belong to this goods receipt project';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION procurement_grn_line_guard();

CREATE FUNCTION procurement_inventory_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE wh_tenant integer; wh_project integer;
BEGIN
  SELECT tenant_id, project_id INTO wh_tenant, wh_project FROM warehouses WHERE id = NEW.warehouse_id;
  IF wh_tenant IS NULL OR wh_tenant <> NEW.tenant_id
     OR (wh_project IS NOT NULL AND wh_project <> NEW.project_id) THEN
    RAISE EXCEPTION 'warehouse does not belong to this project/tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_guard BEFORE INSERT OR UPDATE ON inventory_transactions
  FOR EACH ROW EXECUTE FUNCTION procurement_inventory_guard();

CREATE FUNCTION procurement_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON warehouses FOR EACH ROW EXECUTE FUNCTION procurement_touch();
CREATE TRIGGER touch BEFORE UPDATE ON material_requests FOR EACH ROW EXECUTE FUNCTION procurement_touch();
CREATE TRIGGER touch BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION procurement_touch();
CREATE TRIGGER touch BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION procurement_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON warehouses, material_requests, material_request_lines,
  purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines,
  inventory_transactions TO pmo_app;
GRANT SELECT ON stock_balances TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE warehouses_id_seq, material_requests_id_seq,
  material_request_lines_id_seq, purchase_orders_id_seq, purchase_order_lines_id_seq,
  goods_receipts_id_seq, goods_receipt_lines_id_seq, inventory_transactions_id_seq TO pmo_app;
GRANT SELECT ON warehouses, material_requests, material_request_lines, purchase_orders,
  purchase_order_lines, goods_receipts, goods_receipt_lines, inventory_transactions, stock_balances TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
