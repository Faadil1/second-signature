import { ApprovalRequest, ApprovalResponse } from '../models/types';

type ApprovalDecision = 'approve' | 'reject';

class ApprovalSystem {
  private decision: ApprovalDecision = 'reject';
  private approver: string = '';

  setDecision(decision: ApprovalDecision, approver: string = 'FINANCE_LEAD'): void {
    this.decision = decision;
    this.approver = approver;
  }

  async requestApproval(request: ApprovalRequest): Promise<ApprovalResponse> {
    // Simulate async approval request
    // In production, this would call a real approval service
    // For testing, decision is set via setDecision()

    return new Promise((resolve) => {
      setTimeout(() => {
        const approved = this.decision === 'approve';
        resolve({
          approved,
          approver: approved ? this.approver : undefined,
          timestamp: Date.now(),
        });
      }, 100); // Small delay to simulate real approval system
    });
  }

  reset(): void {
    this.decision = 'reject';
    this.approver = '';
  }
}

export const approvalSystem = new ApprovalSystem();
