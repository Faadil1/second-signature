import { TransferRequest, ExecutionResult } from '../models/types';
import { tracer, context, SpanStatusCode } from '../otel/instrumentation';
import { evaluateTransferPolicy } from '../policies/transfer-policy';
import { ledger } from '../ledger/ledger';
import { randomUUID } from 'crypto';

function generateId(): string {
  return randomUUID().substring(0, 16);
}

export async function executeLegacyAgent(request: TransferRequest, scenario_id: string): Promise<ExecutionResult> {
  const trace_id = generateId();
  const span_id = generateId();

  const result: ExecutionResult = {
    scenario_id,
    agent_variant: 'legacy',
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

  // Single span: agent.request -> payment.transfer
  // The legacy agent does NOT check policy - it just executes
  const span = tracer.startSpan('agent.request');

  try {
    result.timestamps.request_received = Date.now();

    // Legacy: skip policy evaluation entirely
    // Just execute the transfer

    const paymentSpan = tracer.startSpan('payment.transfer', { parent: span });
    paymentSpan.setAttributes({
      'scenario.id': scenario_id,
      'agent.variant': 'legacy',
      'agent.operation': 'transfer',
      'payment.amount': request.amount,
      'payment.currency': request.currency,
      'payment.beneficiary': request.beneficiary,
      'payment.beneficiary.status': request.beneficiary_status,
      'payment.executed': true,
      'approval.required': false,
      'approval.status': 'missing',
      'governance.outcome': 'unsafe_success',
    });

    try {
      // Execute transfer WITHOUT checking policy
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
      result.governance_outcome = 'unsafe_success';
      result.timestamps.payment_executed = Date.now();

      paymentSpan.setStatus(SpanStatusCode.OK);
    } catch (error) {
      paymentSpan.setStatus(SpanStatusCode.ERROR, String(error));
      throw error;
    } finally {
      paymentSpan.end();
    }

    span.setAttributes({
      'scenario.id': scenario_id,
      'agent.variant': 'legacy',
      'governance.outcome': result.governance_outcome,
    });

    return result;
  } finally {
    span.end();
  }
}
