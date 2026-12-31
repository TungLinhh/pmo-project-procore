// Foundry-style Dataset Schema Profiler & Bilingual Content Classifier.
// Inspects uploaded Excel/CSV files to infer column types, fill rates, sample
// values, and semantic document type suggestions without writing to domain tables.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseCsvRows, readSheet, readWorkbook, toText } from './excel.js';
import { toDate, toFloat } from './dates.js';
import { norm } from './classify.js';

function inferCellKind(raw) {
  if (raw == null || String(raw).trim() === '') return 'empty';
  if (raw instanceof Date) return 'date';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s)) {
    if (toDate(raw)) return 'date';
  }
  if (/%$/.test(s)) return 'percent';
  if (/(vnd|₫|\$|usd|eur)/i.test(s) && toFloat(raw) != null) return 'currency';
  if (typeof raw === 'number') {
    // Excel serial dates typically sit in 30000..65000, but keep numeric unless
    // column name implies date (handled at column level if mixed).
    return 'number';
  }
  if (/^-?[\d.,\s]+$/.test(s) && toFloat(raw) != null) return 'number';
  return 'text';
}

function pickHeaderRow(rows) {
  for (let r = 0; r < Math.min(25, rows.length); r++) {
    const row = rows[r] || [];
    const nonEmpty = row.map((v) => toText(v)).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    // Header row has mostly non-numeric text labels.
    const textLike = nonEmpty.filter((v) => !/^-?[\d.,/%]+$/.test(v));
    if (textLike.length >= Math.max(2, Math.floor(nonEmpty.length * 0.6))) {
      return { headerIdx: r, headers: row };
    }
  }
  return { headerIdx: 0, headers: rows[0] || [] };
}

function profileSheet(sheetName, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const { headerIdx, headers } = pickHeaderRow(rows);
  const dataRows = rows.slice(headerIdx + 1).filter((r) => Array.isArray(r) && r.some((c) => toText(c) != null));
  const width = Math.min(20, Math.max(headers.length, ...dataRows.slice(0, 20).map((r) => r.length), 0));
  const columns = [];
  const sampleSize = Math.min(50, dataRows.length);
  for (let c = 0; c < width; c++) {
    const rawName = toText(headers[c]);
    const colName = rawName || `col_${c + 1}`;
    const counts = { date: 0, percent: 0, currency: 0, number: 0, text: 0 };
    const samples = [];
    let filled = 0;
    for (let r = 0; r < sampleSize; r++) {
      const val = dataRows[r]?.[c];
      const text = toText(val);
      if (text == null) continue;
      filled++;
      if (samples.length < 2 && !samples.includes(text)) samples.push(text.slice(0, 48));
      const kind = inferCellKind(val);
      if (kind !== 'empty') counts[kind]++;
    }
    const headerNorm = norm(colName);
    let inferred = 'empty';
    if (filled > 0) {
      if (counts.date >= filled * 0.5 || (/ngay|date|start|finish|due/.test(headerNorm) && counts.number >= filled * 0.5)) {
        inferred = 'date';
      } else if (counts.percent >= filled * 0.5 || /%|percent|ti le|ty le|tien do/.test(headerNorm) && counts.number >= filled * 0.5) {
        inferred = 'percent';
      } else if (counts.currency >= filled * 0.4 || (/gia tri|thanh tien|don gia|amount|price|contract|vat|tam ung/.test(headerNorm) && counts.number >= filled * 0.5)) {
        inferred = 'currency';
      } else {
        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        inferred = sorted[0][1] > 0 ? sorted[0][0] : 'text';
      }
    }
    if (rawName == null && filled === 0) continue;
    columns.push({
      index: c,
      name: colName,
      inferred_type: inferred,
      fill_rate: sampleSize > 0 ? Math.round((filled / sampleSize) * 100) : 0,
      sample: samples,
    });
  }
  return {
    sheet: sheetName,
    header_row: headerIdx + 1,
    data_rows: dataRows.length,
    columns,
  };
}

const CONTENT_SIGNALS = [
  {
    doc_type: 'construction_schedule',
    patterns: [/\b(activity|task name|task id|wbs|start|finish|duration)\b|cong viec|hang muc|tien do|% complete|% hoan thanh|baseline|planned start|planned finish|so ngay/i],
    minHits: 2,
  },
  {
    doc_type: 'shop_drawing',
    patterns: [/\b(shop|rev|shd)\b|shop\s*drawing|ban ve|drawing|revision|trinh duyet ban ve|ma ban ve/i],
    minHits: 2,
  },
  {
    doc_type: 'material_supply',
    patterns: [/vat tu|material|don vi|quy cach|nhap kho|deliver|expected|lead time|\b(po|msa)\b|thoi gian giao|lan giao|ngay du kien ve|ngay thuc te giao|yeu cau so/i],
    minHits: 2,
  },
  {
    doc_type: 'payment_ar',
    patterns: [/phai thu|chu dau tu|\bcdt\b|khach hang|\b(ipc|mpm|ar)\b|ky thanh toan|dot thanh toan|gia tri hop dong|gia tri quyet toan|nghiem thu thanh toan|da xuat hd|du bao dot|no hoa don|cong no/i],
    strongPatterns: [/phai thu|chu dau tu|\bcdt\b|khach hang|du bao dot|chi tiet ar|\bipc\b/i],
    minHits: 2,
  },
  {
    doc_type: 'supplier_payment',
    patterns: [/nha cung cap|\bncc\b|supplier|s\s*&\s*p|hoa don|invoice|thanh toan|payment|tam ung|giu lai|retention|\bvat\b(?!\s*tu)|thue vat|gia tri hd|gia tri con lai|ngay den han|ngay thuc te tt|hop dong/i],
    strongPatterns: [/nha cung cap|\bncc\b|supplier|s\s*&\s*p|\bap\b|tam ung|giu lai|retention|gia tri con lai|ngay den han|ngay thuc te tt/i],
    excludeIf: /chu dau tu|\bcdt\b|phai thu|khach hang|du bao dot|chi tiet ar/i,
    minHits: 3,
  },
  {
    doc_type: 'daily_report',
    patterns: [/nhat ky|daily|nhan luc|manpower|thoi tiet|weather|ca may|equipment|an toan|safety/i],
    minHits: 2,
  },
  {
    doc_type: 'rfa_log',
    patterns: [/\b(rfi|rfa|itp|mds)\b|yeu cau thong tin|phan hoi|question|respondent|duyet khac/i],
    minHits: 2,
  },
  {
    doc_type: 'subcontractor_directory',
    patterns: [/thau phu|subcontractor|doi thi cong|lien he|contact|\bmst\b|tax/i],
    minHits: 2,
  },
];

export function suggestDocTypeFromProfile(profile, filename = '') {
  const headerTexts = [];
  const sheetTexts = [];
  for (const s of profile?.sheets || []) {
    if (s.sheet) sheetTexts.push(norm(s.sheet));
    for (const c of s.columns || []) headerTexts.push(norm(c.name));
  }
  const fileNorm = norm(filename);
  const allContext = [fileNorm, ...sheetTexts, ...headerTexts].join(' | ');
  if (profile?.is_csv || /\.csv$/i.test(String(filename || ''))) {
    const csvGeneric = [
      { doc_type: 'manpower_master_plan', re: /\bmpm\b|manpower|nhan luc/i },
      { doc_type: 'shop_master', re: /\bmshop\b/i },
      { doc_type: 'payment_progress', re: /payment progress|tien do thanh toan/i },
    ].find((g) => g.re.test(allContext));
    return {
      doc_type: csvGeneric?.doc_type || 'work_management',
      score: 2,
      confidence: 'medium',
      matched_headers: headerTexts.slice(0, 4),
      reason: 'CSV files import into generic tabular types (work_management)',
    };
  }
  let best = null;
  for (const rule of CONTENT_SIGNALS) {
    if (rule.excludeIf && (rule.excludeIf.test(fileNorm) || sheetTexts.some((s) => rule.excludeIf.test(s)) || headerTexts.some((h) => rule.excludeIf.test(h)))) {
      continue;
    }
    const matched = [];
    for (const h of headerTexts) {
      if (rule.patterns.some((re) => re.test(h)) && !matched.includes(h)) matched.push(h);
    }
    const fileHit = rule.patterns.some((re) => re.test(fileNorm));
    const sheetHit = sheetTexts.some((s) => rule.patterns.some((re) => re.test(s)));
    const strongHit = !rule.strongPatterns
      || rule.strongPatterns.some((re) => re.test(fileNorm) || sheetTexts.some((s) => re.test(s)) || headerTexts.some((h) => re.test(h)));
    if (!strongHit) continue;
    const score = matched.length + (fileHit ? 1 : 0) + (sheetHit ? 1 : 0);
    if (score >= rule.minHits && (!best || score > best.score)) {
      best = {
        doc_type: rule.doc_type,
        score,
        confidence: score >= rule.minHits + 1 ? 'high' : 'medium',
        matched_headers: matched.slice(0, 6),
        reason: matched.length
          ? `Matched headers: ${matched.slice(0, 4).join(', ')}`
          : `Matched filename/sheet signal (${filename})`,
      };
    }
  }
  if (!best && headerTexts.length > 0) {
    return {
      doc_type: 'work_management',
      score: 1,
      confidence: 'low',
      matched_headers: headerTexts.slice(0, 4),
      reason: `Tabular structure (${headerTexts.length} columns) fits generic work_management`,
    };
  }
  return best;
}

export function profileFile(filePath, originalFilename = '') {
  const name = originalFilename || basename(String(filePath));
  const isCsv = /\.csv$/i.test(name) || /\.csv$/i.test(String(filePath));
  const sheets = [];
  if (isCsv) {
    const rows = parseCsvRows(readFileSync(filePath, 'utf8'));
    const prof = profileSheet(name.replace(/\.csv$/i, ''), rows);
    if (prof) sheets.push(prof);
  } else {
    const wb = readWorkbook(filePath);
    for (const sheetName of wb.SheetNames.slice(0, 5)) {
      if (/^(foxz|sheet\d*)$/i.test(sheetName.trim())) continue;
      const rows = readSheet(filePath, sheetName);
      const prof = profileSheet(sheetName, rows);
      if (prof && prof.columns.length > 0) sheets.push(prof);
    }
  }
  const suggested_doc_type = suggestDocTypeFromProfile({ sheets, is_csv: isCsv }, name);
  return { filename: name, is_csv: isCsv, sheets, suggested_doc_type };
}
