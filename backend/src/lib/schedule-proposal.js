import { createHash } from 'node:crypto';
import { localDateStr } from './dates.js';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const rows = async (db, sql, args) => db.query ? (await db.query(sql, args)).rows : db.prepare(sql).allAsync(...args);

// Fingerprint generations (same transition as baseline.js):
// gen 1 (legacy) hashed `{...inputs, anchor: <today>}`. The anchor made an
// unchanged project produce a different hash on the next day, so stored
// proposals went stale by themselves. gen 2 hashes only the inputs.
// gen 1 is accepted ONLY when an anchor taken from the row's own metadata
// reproduces the stored hash; it is never accepted blindly.
// Remove the gen-1 path once no stored `source_fingerprint` predates this
// change (measure: classifyProposalFingerprint no longer returns
// `legacy_match`). Do not extend the window.
export const PROPOSAL_FINGERPRINT_GENERATIONS = Object.freeze({
  current: 'v2-inputs-only',
  legacy: Object.freeze(['v1-inputs-plus-anchor']),
});

async function proposalPayload(db, projectId, tenantId) {
  const project = await rows(db, 'SELECT id, start_date::text, end_date::text FROM projects WHERE id=$1 AND tenant_id=$2', [projectId, tenantId]);
  if (!project.length) throw Object.assign(new Error('Project not found'), { status: 404 });
  // Nguồn lịch theo miền progress: fingerprint phải đổi khi activities đổi,
  // nếu không proposal v2 không bao giờ stale. Legacy giữ nguyên payload cũ.
  const src = await rows(db, "SELECT EXISTS(SELECT 1 FROM activities WHERE project_id=$1 AND status NOT IN ('DRAFT','CANCELLED','VOID')) AS v2", [projectId]);
  const isV2 = src[0]?.v2 === true;
  const schedule = isV2
    ? await rows(db, 'SELECT to_jsonb(s) AS data FROM activities s WHERE project_id=$1 ORDER BY id', [projectId])
    : await rows(db, 'SELECT to_jsonb(s) AS data FROM construction_schedule_items s WHERE project_id=$1 ORDER BY id', [projectId]);
  const links = isV2 ? [] : await rows(db, 'SELECT to_jsonb(l) AS data FROM schedule_links l WHERE project_id=$1 ORDER BY id', [projectId]);
  const holidays = await rows(db, 'SELECT to_jsonb(h) AS data FROM site_holidays h WHERE tenant_id IS NULL OR tenant_id=$1 ORDER BY id', [tenantId]);
  return { project, schedule, links, holidays };
}

// `anchor === undefined` is gen 2; a day string is gen 1.
const hashPayload = (payload, anchor) => createHash('sha256')
  .update(JSON.stringify(stable(anchor === undefined ? payload : { ...payload, anchor })))
  .digest('hex');

// Capture all inputs that can change the reviewed dates, including graph and holidays.
export async function proposalFingerprint(db, projectId, tenantId) {
  return hashPayload(await proposalPayload(db, projectId, tenantId));
}

// gen 1 hash for a known anchor day. Only for verifying stored proposals.
export async function legacyProposalFingerprint(db, projectId, tenantId, anchor) {
  return hashPayload(await proposalPayload(db, projectId, tenantId), String(anchor).slice(0, 10));
}

const dayOf = (value) => {
  if (value == null || value === '') return null;
  return value instanceof Date ? localDateStr(value) : String(value).slice(0, 10);
};

// Bounded anchor candidates from stored timestamps. ±1 day absorbs the
// boundary between the server timezone and the business timezone (a hash made
// at 00:30 +07 may be stored with the previous UTC day).
export function legacyAnchorCandidates(...values) {
  const days = new Set();
  for (const value of values) {
    const day = dayOf(value);
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const t = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(t)) continue;
    for (const offset of [-1, 0, 1]) days.add(new Date(t + offset * 86400000).toISOString().slice(0, 10));
  }
  return [...days].sort();
}

export async function classifyProposalFingerprint(db, projectId, tenantId, storedHash, { anchors = [] } = {}) {
  const payload = await proposalPayload(db, projectId, tenantId);
  const current = hashPayload(payload);
  if (storedHash == null || storedHash === '') return { status: 'missing', matches: false, current };
  if (String(storedHash) === current) return { status: 'current', matches: true, current };
  const candidates = legacyAnchorCandidates(...anchors);
  for (const anchor of candidates) {
    if (hashPayload(payload, anchor) === String(storedHash)) {
      return { status: 'legacy_match', matches: true, current, anchor };
    }
  }
  // Anchors exist but none reproduce it: the inputs changed (stale). Without
  // an anchor there is no way to recompute gen 1 → unverified, never current.
  return { status: candidates.length ? 'stale' : 'legacy_unverified', matches: false, current };
}

// Thông điệp phải nói được LÝ DO, không chỉ nói "stale": người dùng cần biết
// dữ liệu đã đổi (nên xem lại và preview lại) hay hash thuộc thế hệ cũ không
// xác minh được (nên tạo lại đề xuất). `concurrency.mjs` và các bài UI dựa vào
// chữ "changed" để khẳng định thông điệp giải thích đúng nguyên nhân.
const fingerprintError = (status) => {
  const unverified = status === 'legacy_unverified';
  const message = unverified
    ? 'Proposal fingerprint is from a legacy generation that cannot be verified; preview again before approval'
    : status === 'missing'
      ? 'Proposal has no stored fingerprint; preview again before approval'
      : 'Project inputs changed since this proposal was previewed; preview again before approval';
  const error = Object.assign(new Error(message), { status: 409 });
  error.code = unverified ? 'LEGACY_UNVERIFIED' : 'STALE';
  error.fingerprint_status = status;
  return error;
};

export async function requireFreshProposal(db, scenario, tenantId) {
  const expected = scenario.result?.source_fingerprint;
  const check = await classifyProposalFingerprint(db, scenario.project_id, tenantId, expected, {
    anchors: [scenario.created_at, scenario.applied_at],
  });
  if (!check.matches) throw fingerprintError(check.status);
  return check;
}

// Same contract for fingerprints stored outside `source_fingerprint`
// (`source_fingerprint_after` in schedule_scenarios).
export async function requireFreshProposalHash(db, projectId, tenantId, storedHash, { anchors = [] } = {}) {
  const check = await classifyProposalFingerprint(db, projectId, tenantId, storedHash, { anchors });
  if (!check.matches) throw fingerprintError(check.status);
  return check;
}
