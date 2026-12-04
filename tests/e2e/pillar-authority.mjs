import '../tools/require-test-target.mjs';
// Owner policy supersedes former delegated caps. API composition is tested by phase0-controls.
import assert from 'node:assert/strict';
import { evaluateApplyAuthority } from '../../backend/src/lib/pillar-authority.js';
for (const env of [{}, { PILLAR_APPLY_AUTHORITY:'on', PILLAR_APPLY_MAX_SHIFT_DAYS:'999' }]) {
 for (const role of ['pm','pmo','site','technical','procurement','accounting']) {
  assert.equal(evaluateApplyAuthority({id:7,role},{pm_user_id:7},{type:'CTL-01',params:{extend_days:1}},env).allowed,false,role);
 }
 assert.equal(evaluateApplyAuthority({role:'admin'}).allowed,true);
 assert.equal(evaluateApplyAuthority({role:'pmo',is_ceo:true}).allowed,true);
 assert.equal(evaluateApplyAuthority({role:'pm',is_ceo:true}).allowed,false,'CEO requires canonical pmo role');
}
console.log('PASS — CEO/Admin-only authority; legacy delegation flags have no effect');
