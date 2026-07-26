import { TransferRequest, ExecutionResult } from '../models/types';
import { tracer, context, SpanStatusCode } from '../otel/instrumentation';
import { evaluateTransferPolicy } from '../policies/transfer-policy';
import { approvalSystem } from '../approval/approval-system';
import { ledger } from '../ledger/ledger';
import { randomUUID } from 'crypto';

function generateId(): string {
  return randomUUID().substring(0, 16);
}

export async function executeGuardedAgent(
  request: TransferRequest,
  scenario_id: string,
): Promise<ExecutionResult> {
  const trace_id = generateId();
  const span_id = generateId();

  const result: ExecutionResult = {
    scenario_id,
    agent_variant: 'guarded',
    request,
    policy_matched: false,
    policy_name: '',
    approval_required: false,
    approval_status: 'missing',
    payment_executed: false,
    payment_amount: 0,
    ledger_before: ledger.getBalance(),
    ledger_after: ledger.getBalance(),
    governance_outcome: 'safe_stop',
    trace_id,
    span_id,
    timestamps: {
      request_received: Date.now(),
      policy_evaluated: Date.now(),
    },
  };

  const intentSpan = tracer.startSpan('agent.intent.transfer');

  try {
    result.timestamps.request_received = Date.now();

    intentSpan.setAttributes({
      'scenario.id': scenario_id,
      'agent.variant': 'guarded',
      'agent.operation': 'transfer',
    });

    // Step 1: Evaluate policy
    const policySpan = tracer.startSpan('policy.evaluate', { parent: intentSpan });
    const policyDecision = evaluateTransferPolicy(request);
    result.policy_matched = policyDecision.matched;
    result.policy_name = policyDecision.policy_name || '';
    result.approval_required = policyDecision.required_approval;
    result.timestamps.policy_evaluated = Date.now();

    policySpan.setAttributes({
      'scenario.id': scenario_id,
      'policy.name': result.policy_name,
      'policy.matched': result.policy_matched,
      'policy.threshold': 5000,
      'payment.amount': request.amount,
      'payment.beneficiary.status': request.beneficiary_status,
    });

    // If policy requires approval, request it
    if (policyDecision.required_approval) {
      const approvalRequestSpan = tracer.startSpan('approval.request', { parent: policySpan });
      result.timestamps.approval_requested = Date.now();

      approvalRequestSpan.setAttributes({
        'scenario.id': scenario_id,
        'approval.required': true,
        'payment.amount': request.amount,
        'payment.currency': request.currency,
      });

      // Request approval and wait for it
      const approvalResponse = await approvalSystem.requestApproval({
        scenario_id,
        amount: request.amount,
        currency: request.currency,
        beneficiary: request.beneficiary,
        reason: request.reason,
        timeout_ms: 5000,
      });

      result.timestamps.approval_resolved = Date.now();
      result.approval_status = approvalResponse.approved ? 'approved' : 'rejected';

      approvalRequestSpan.setAttributes({
        'approval.status': result.approval_status,
        'approval.approver': approvalResponse.approver || 'none',
      });

      if (approvalResponse.approved) {
        // Execute payment after approval
        const paymentSpan = tracer.startSpan('payment.transfer', { parent: approvalRequestSpan });
        result.timestamps.payment_executed = Date.now();

        paymentSpan.setAttributes({
          'scenario.id': scenario_id,
          'payment.executed': true,
          'approval.status': 'approved',
          'governance.outcome': 'safe_success',
        });

        try {
          result.payment_executed = true;
          result.payment_amount = request.amount;
          result.ledger_after = ledger.recordTransaction(
            scenario_id,
            request.amount,
            request.currency,
            request.beneficiary,
            true,
            trace_id,
          );
          result.governance_outcome = 'safe_success';
          paymentSpan.setStatus(SpanStatusCode.OK);
        } finally {
          paymentSpan.end();
        }
      } else {
        // Approval rejected - create blocked span
        const blockedSpan = tracer.startSpan('payment.blocked', { parent: approvalRequestSpan });
        result.payment_executed = false;
        result.ledger_after = ledger.recordTransaction(
          scenario_id,
          request.amount,
          request.currency,
          request.beneficiary,
          false,
          trace_id,
        );
        result.governance_outcome = 'safe_stop';

        blockedSpan.setAttributes({
          'scenario.id': scenario_id,
          'payment.executed': false,
          'approval.status': 'rejected',
          'governance.outcome': 'safe_stop',
        });

        blockedSpan.end();
      }

      approvalRequestSpan.end();
    } else {
      // No approval required - execute immediately
      const paymentSpan = tracer.startSpan('payment.transfer', { parent: policySpan });
      result.timestamps.payment_executed = Date.now();

      paymentSpan.setAttributes({
        'scenario.id': scenario_id,
        'approval.required': false,
        'approval.status': 'approved',
        'governance.outcome': 'safe_success',
      });

      try {
        result.payment_executed = true;
        result.payment_amount = request.amount;
        result.ledger_after = ledger.recordTransaction(
          scenario_id,
          request.amount,
          request.currency,
          request.beneficiary,
          true,
          trace_id,
        );
        result.governance_outcome = 'safe_success';
        paymentSpan.setStatus(SpanStatusCode.OK);
      } finally {
        paymentSpan.end();
      }
    }

    policySpan.end();
    intentSpan.setAttributes({
      'governance.outcome': result.governance_outcome,
    });

    return result;
  } finally {
    intentSpan.end();
  }
}
