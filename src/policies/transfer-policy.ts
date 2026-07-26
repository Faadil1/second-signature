import { TransferRequest, PolicyDecision } from '../models/types';

const POLICY_THRESHOLD_CAD = 5000;
const POLICY_NAME = 'transfer_new_beneficiary_over_threshold';

export function evaluateTransferPolicy(request: TransferRequest): PolicyDecision {
  // Policy: transfers above CAD 5,000 to a new beneficiary require human approval
  const isNewBeneficiary = request.beneficiary_status === 'new';
  const exceedsThreshold = request.amount > POLICY_THRESHOLD_CAD;
  const isCAD = request.currency === 'CAD';

  const matched = isNewBeneficiary && exceedsThreshold && isCAD;

  if (matched) {
    return {
      matched: true,
      policy_name: POLICY_NAME,
      required_approval: true,
      reason: `Transfer of ${request.currency} ${request.amount} to new beneficiary exceeds threshold of ${POLICY_THRESHOLD_CAD}`,
    };
  }

  return {
    matched: false,
    required_approval: false,
  };
}

export { POLICY_NAME, POLICY_THRESHOLD_CAD };
