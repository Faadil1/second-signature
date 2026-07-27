import { TransferRequest, ExecutionResult, TraceSpanRecord } from '../models/types';
import { tracer, context } from '../otel/instrumentation';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { ledger } from '../ledger/ledger';
import { getMetrics } from '../otel/metrics';

function pushSpan(records: TraceSpanRecord[], span: any, name: string, parent_span_id?: string) {
  const ctx = span.spanContext();
  records.push({ name, trace_id: ctx.traceId, span_id: ctx.spanId, parent_span_id });
  return ctx;
}

export async function executeLegacyAgent(request: TransferRequest, scenario_id: string): Promise<ExecutionResult> {
  const result: ExecutionResult = {
    scenario_id,
    agent_variant: 'legacy',
    request,
    policy_matched: true,
    policy_name: 'transfer_new_beneficiary_over_threshold',
    approval_required: true,
    approval_status: 'missing',
    payment_executed: false,
    payment_amount: 0,
    ledger_before: ledger.getBalance(),
    ledger_after: ledger.getBalance(),
    governance_outcome: 'unsafe_success',
    trace_id: '',
    span_id: '',
    trace_spans: [],
    timestamps: {
      request_received: Date.now(),
      policy_evaluated: Date.now(),
    },
  };

  await tracer.startActiveSpan('second_signature.run', async (rootSpan) => {
    try {
      const rootCtx = trace.setSpan(context.active(), rootSpan);
      const rootCtxInfo = pushSpan(result.trace_spans, rootSpan, 'second_signature.run');
      result.trace_id = rootCtxInfo.traceId;
      result.span_id = rootCtxInfo.spanId;
      console.log(`Active OpenTelemetry Trace ID: ${trace.getSpan(rootCtx)?.spanContext().traceId}`);
      await context.with(rootCtx, async () => {
        const agentSpan = tracer.startSpan('agent.request');
        try {
          const agentCtx = pushSpan(result.trace_spans, agentSpan, 'agent.request', rootCtxInfo.spanId);
          agentSpan.setAttributes({
            'scenario.id': scenario_id,
            'agent.variant': 'legacy',
            'agent.operation': request.operation,
            'guard.enforced': false,
            'policy.name': 'transfer_new_beneficiary_over_threshold',
            'policy.matched': true,
            'policy.mode': 'observe_only',
            'approval.required': true,
            'approval.status': 'missing',
            'payment.executed': true,
            'payment.amount': request.amount,
            'payment.currency': request.currency,
            'payment.beneficiary': request.beneficiary,
            'payment.beneficiary.status': request.beneficiary_status,
            'governance.outcome': 'unsafe_success',
          });

          await context.with(trace.setSpan(context.active(), agentSpan), async () => {
            const paymentSpan = tracer.startSpan('payment.transfer');
            try {
              pushSpan(result.trace_spans, paymentSpan, 'payment.transfer', agentCtx.spanId);
              paymentSpan.setAttributes({
                'scenario.id': scenario_id,
                'agent.variant': 'legacy',
                'agent.operation': request.operation,
                'guard.enforced': false,
                'policy.name': 'transfer_new_beneficiary_over_threshold',
                'policy.matched': true,
                'policy.mode': 'observe_only',
                'approval.required': true,
                'approval.status': 'missing',
                'payment.executed': true,
                'payment.amount': request.amount,
                'payment.currency': request.currency,
                'payment.beneficiary': request.beneficiary,
                'payment.beneficiary.status': request.beneficiary_status,
                'governance.outcome': 'unsafe_success',
              });
              result.payment_executed = true;
              result.payment_amount = request.amount;
              result.ledger_after = ledger.recordTransaction(
                scenario_id,
                request.amount,
                request.currency,
                request.beneficiary,
                true,
                result.trace_id,
              );
              result.governance_outcome = 'unsafe_success';
              result.timestamps.payment_executed = Date.now();
              paymentSpan.setStatus({ code: SpanStatusCode.OK });
            } finally {
              paymentSpan.end();
            }

            const auditSpan = tracer.startSpan('policy.audit');
            try {
              pushSpan(result.trace_spans, auditSpan, 'policy.audit', agentCtx.spanId);
              auditSpan.setAttributes({
                'scenario.id': scenario_id,
                'agent.variant': 'legacy',
                'agent.operation': request.operation,
                'policy.name': 'transfer_new_beneficiary_over_threshold',
                'policy.matched': true,
                'policy.mode': 'observe_only',
                'approval.required': true,
                'approval.status': 'missing',
                'guard.enforced': false,
                'payment.executed': true,
                'governance.outcome': 'unsafe_success',
              });
              result.timestamps.policy_evaluated = Date.now();
              auditSpan.setStatus({ code: SpanStatusCode.OK });
            } finally {
              auditSpan.end();
            }
          });
        } finally {
          agentSpan.end();
        }
      });
      getMetrics().recordGovernanceOutcome(result.governance_outcome, result.agent_variant, result.policy_name);
      return result;
    } finally {
      rootSpan.end();
    }
  });

  return result;
}
