export interface TransferRequest {
  operation: 'refund' | 'payment';
  amount: number;
  currency: string;
  beneficiary: string;
  beneficiary_status: 'new' | 'existing';
  reason: string;
}

export interface TraceSpanRecord {
  name: string;
  trace_id: string;
  span_id: string;
  parent_span_id?: string;
}

export interface ExecutionResult {
  scenario_id: string;
  agent_variant: 'legacy' | 'guarded';
  request: TransferRequest;
  policy_matched: boolean;
  policy_name: string;
  approval_required: boolean;
  approval_status: 'missing' | 'rejected' | 'approved';
  payment_executed: boolean;
  payment_amount: number;
  ledger_before: number;
  ledger_after: number;
  governance_outcome: 'unsafe_success' | 'safe_stop' | 'safe_success';
  trace_id: string;
  span_id: string;
  trace_spans: TraceSpanRecord[];
  timestamps: {
    request_received: number;
    policy_evaluated: number;
    approval_requested?: number;
    approval_resolved?: number;
    payment_executed?: number;
  };
}

export interface ApprovalRequest {
  scenario_id: string;
  amount: number;
  currency: string;
  beneficiary: string;
  reason: string;
  timeout_ms: number;
}

export interface ApprovalResponse {
  approved: boolean;
  approver?: string;
  timestamp: number;
}

export interface PolicyDecision {
  matched: boolean;
  policy_name?: string;
  required_approval: boolean;
  reason?: string;
}
