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
    patterns: [/activity|task name|task id|wbs|cong viec|hang muc|ti[eê]n do|% complete|% hoan thanh|baseline|planned start|planned finish|start|finish|duration|so ngay/i],
    minHits: 2,
  },
  {
    doc_type: 'shop_drawing',
    patterns: [/shop|ban ve|drawing|revision|rev|shd|trinh duyet ban ve|ma ban ve/i],
    minHits: 2,
  },
  {
    doc_type: 'material_supply',
    patterns: [/vat tu|material|don vi|quy cach|nhap kho|deliver|expected|lead time|po|msa/i],
    minHits: 2,
  },
  {
    doc_type: 'supplier_payment',
    patterns: [/nha cung cap|ncc|supplier|hoa don|invoice|thanh toan|payment|tam ung|giu lai|retention|vat|hop dong/i],
    minHits: 3,
  },
  {
    doc_type: 'payment_ar',
    patterns: [/phai thu|chu dau tu|ipc|ky thanh toan|gia tri hop dong|nghiem thu thanh toan|ar|mpm/i],
    minHits: 2,
  },
  {
    doc_type: 'daily_report',
    patterns: [/nhat ky|daily|nhan luc|manpower|thoi tiet|weather|ca may|equipment|an toan|safety/i],
    minHits: 2,
  },
  {
    doc_type: 'rfa_log',
    patterns: [/rfi|rfa|yeu cau thong tin|phan hoi|question|respondent|duyet khac|itp|mds/i],
    minHits: 2,
  },
  {
    doc_type: 'subcontractor_directory',
    patterns: [/thau phu|subcontractor|doi thi cong|lien he|contact|mst|tax/i],
    minHits: 2,
  },
];

export function suggestDocTypeFromProfile(profile, filename = '') {
  const headerTexts = [];
  for (const s of profile?.sheets || []) {
    for (const c of s.columns || []) headerTexts.push(norm(c.name));
  }
  const joinedHeaders = headerTexts.join(' | ');
  const fileNorm = norm(filename);
  let best = null;
  for (const rule of CONTENT_SIGNALS) {
    const matched = [];
    for (const h of headerTexts) {
      if (rule.patterns.some((re) => re.test(h)) && !matched.includes(h)) matched.push(h);
    }
    const fileHit = rule.patterns.some((re) => re.test(fileNorm));
    const score = matched.length + (fileHit ? 1 : 0);
    if (score >= rule.minHits && (!best || score > best.score)) {
      best = {
        doc_type: rule.doc_type,
        score,
        confidence: score >= rule.minHits + 1 ? 'high' : 'medium',
        matched_headers: matched.slice(0, 6),
        reason: matched.length
          ? `Matched headers: ${matched.slice(0, 4).join(', ')}`
          : `Matched filename signal (${filename})`,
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
  void joinedHeaders;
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
  const suggested_doc_type = suggestDocTypeFromProfile({ sheets }, name);
  return { filename: name, is_csv: isCsv, sheets, suggested_doc_type };
}
