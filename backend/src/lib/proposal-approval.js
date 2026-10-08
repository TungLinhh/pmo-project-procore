// One decision policy for AI/planner proposals. Project access remains a route boundary.
export function evaluateProposalAuthority(user) {
  const allowed = user?.role === 'admin' || (user?.role === 'pmo' && !!user?.is_ceo);
  return { allowed, basis: allowed ? 'privileged' : 'role', reason: 'CEO/Admin approval required' };
}

export async function approvalContext(client, req, meta) {
  const tables = { data_readiness: 'data_readiness_drafts', planner_resource: 'planner_resource_inputs', suspension: 'project_suspensions', planner_draft: 'planner_drafts', schedule_scenario: 'schedule_scenarios', pillar_scenario: 'pillar_scenarios', ai_progress_proposal: 'ai_drafts', ai_draft: 'ai_drafts' };
  const table = tables[meta.resourceType];
  if (!table || !['APPLY', 'ROLLBACK', 'AI_PROPOSAL_APPLY', 'AI_PROPOSAL_ROLLBACK', 'AI_DRAFT_APPROVE'].includes(meta.action)) return meta.context;
  if (!evaluateProposalAuthority(req.user).allowed) throw Object.assign(new Error('CEO/Admin approval required'), { status: 403 });
  const row = (await client.query(`SELECT to_jsonb(t) AS data FROM ${table} t WHERE id = $1`, [meta.resourceId])).rows[0]?.data;
  const author = row?.created_by ?? row?.payload?.created_by ?? null;
  const approver = req.user.id;
  const selfApproved = author != null && Number(author) === Number(approver);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (selfApproved && !reason) throw Object.assign(new Error('Self-approval requires a reason'), { status: 422 });
  if (reason.length > 2000) throw Object.assign(new Error('Approval reason must be at most 2000 characters'), { status: 422 });
  const skipped = table==='planner_drafts'&&row?.decision_set_id ? (await client.query("SELECT id FROM planner_drafts WHERE decision_set_id=$1 AND id<>$2 AND status='DRAFT' ORDER BY id",[row.decision_set_id,row.id])).rows.map(r=>r.id):undefined;
  return { ...meta.context, author, approver, self_approved: selfApproved, reason: reason || null, ...(skipped?{skipped_draft_ids:skipped,decision_set_id:row.decision_set_id}:{}) };
}
