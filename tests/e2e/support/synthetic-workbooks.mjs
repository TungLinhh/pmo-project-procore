import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import XLSX from 'xlsx';

function fixture(name, rows, sheet) {
  const dir = mkdtempSync(join(tmpdir(), 'pmo-synthetic-workbook-'));
  const path = join(dir, name);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheet);
  writeFileSync(path, XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  return { dir, path, close: () => rmSync(dir, { recursive: true, force: true }) };
}

export function supplierWorkbook(count = 60) {
  const header = ['Ma hieu','Ten vat tu','So HD','Nha cung cap','Nhan hieu','Yeu cau so','Lan giao','Thoi gian giao','Ngay yeu cau','Ngay ky hop dong','Ngay du kien','Ngay thuc te giao','Nghiem thu','Status','Ghi chu','Gia tri hop dong','Tam ung','Gia tri con lai','Ho so TT','Den han du kien','Ngay den han','Ngay thuc te TT'];
  const rows = Array.from({ length: count }, (_, i) => {
    const value = 1000 + i;
    const paid = i % 3 === 0;
    return [`SYN-VT-${i+1}`,`Synthetic material ${i+1}`,`SYN-HD-${i+1}`,'Synthetic supplier','',`SYN-PR-${i+1}`,1,'','01/01/2026','01/01/2026','10/01/2026','10/01/2026','',paid?'PAID':'PENDING','Synthetic only',value,0,paid?0:value,'02/01/2026','15/01/2026','15/01/2026',paid?'15/01/2026':null];
  });
  return { ...fixture('synthetic-supplier-payment.xlsx', [['Synthetic supplier payment fixture'],header,...rows], 'SUPPLIER PAYMENTS'), count };
}

export function reconciliationWorkbook() {
  const rows = [
    ['Synthetic source reconciliation'],
    [null,null,null,null,'STT','Mã Hiệu','Tên bản vẽ','% HT',null,'Lần 1',null,null,null,'Lần 2','Ngày phê duyệt','Ghi chú'],
    [null,null,null,null,null,null,null,null,null,'Dự kiến','Thực tế','Phản hồi',null,'Dự kiến'],
    [null,null,null,null,null,null,null,null,null,null,null,'BQL','Ngày'],
    [1,null,null,null,null,'SYN-RECON-001','Synthetic source A',0.5,null,'10/01/2026','12/01/2026','A','20/01/2026',null,'01/03/2026','Synthetic'],
    [1,null,null,null,null,'SYN-RECON-001','Synthetic source A',0.5,null,'10/01/2026','12/01/2026','A','20/01/2026',null,'01/03/2026','Synthetic duplicate'],
    [2,null,null,null,null,'SYN-RECON-002','Synthetic source B',1,null,'10/01/2026',null,null,null,null,null,null],
  ];
  return fixture('Shop synthetic.xlsx', rows, 'SHOP SYNTHETIC');
}
