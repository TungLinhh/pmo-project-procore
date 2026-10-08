// CEO/Admin-only policy supersedes historical delegated approval caps.
import { evaluateProposalAuthority } from './proposal-approval.js';

export function evaluateApplyAuthority(user) {
  return evaluateProposalAuthority(user);
}
