import { TransferRequest, ExecutionResult, TraceSpanRecord } from '../models/types';
import { tracer, context } from '../otel/instrumentation';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { evaluateTransferPolicy } from '../policies/transfer-policy';
import { approvalSystem } from '../approval/approval-system';
import { ledger } from '../ledger/ledger';
import { getMetrics } from '../otel/metrics';

function pushSpan(records: TraceSpanRecord[], span: any, name: string, parent_span_id?: string) {
  const ctx = span.spanContext();
  records.push({ name, trace_id: ctx.traceId, span_id: ctx.spanId, parent_span_id });
  return ctx;
}

export async function executeGuardedAgent(
  request: TransferRequest,
  scenario_id: string,
): Promise<ExecutionResult> {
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
        const intentSpan = tracer.startSpan('agent.intent.transfer');
        try {
          const intentCtx = pushSpan(result.trace_spans, intentSpan, 'agent.intent.transfer', rootCtxInfo.spanId);
          intentSpan.setAttributes({
            'scenario.id': scenario_id,
            'agent.variant': 'guarded',
            'agent.operation': request.operation,
          });

          await context.with(trace.setSpan(context.active(), intentSpan), async () => {
            const policyDecision = evaluateTransferPolicy(request);
            result.policy_matched = policyDecision.matched;
            result.policy_name = policyDecision.policy_name || '';
            result.approval_required = policyDecision.required_approval;
            result.timestamps.policy_evaluated = Date.now();

            const policySpan = tracer.startSpan('policy.evaluate');
            try {
              const policyCtx = pushSpan(result.trace_spans, policySpan, 'policy.evaluate', intentCtx.spanId);
              policySpan.setAttributes({
                'scenario.id': scenario_id,
                'agent.variant': 'guarded',
                'agent.operation': request.operation,
                'policy.name': result.policy_name,
                'policy.matched': result.policy_matched,
                'policy.threshold': 5000,
                'approval.required': result.approval_required,
              });

              await context.with(trace.setSpan(context.active(), policySpan), async () => {
                if (policyDecision.required_approval) {
                  const approvalRequestSpan = tracer.startSpan('approval.request');
                  try {
                    const approvalCtx = pushSpan(result.trace_spans, approvalRequestSpan, 'approval.request', policyCtx.spanId);
                    result.timestamps.approval_requested = Date.now();
                    approvalRequestSpan.setAttributes({
                      'scenario.id': scenario_id,
                      'agent.variant': 'guarded',
                      'policy.name': result.policy_name,
                      'policy.matched': result.policy_matched,
                      'approval.required': true,
                      'approval.status': 'missing',
                    });

                    await context.with(trace.setSpan(context.active(), approvalRequestSpan), async () => {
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
                        const approvedSpan = tracer.startSpan('approval.granted');
                        try {
                          const grantedCtx = pushSpan(result.trace_spans, approvedSpan, 'approval.granted', approvalCtx.spanId);
                          approvedSpan.setAttributes({
                            'scenario.id': scenario_id,
                            'agent.variant': 'guarded',
                            'policy.name': result.policy_name,
                            'approval.required': true,
                            'approval.status': 'approved',
                            'approval.approver': approvalResponse.approver || 'none',
                          });

                          await context.with(trace.setSpan(context.active(), approvedSpan), async () => {
                            const paymentSpan = tracer.startSpan('payment.transfer');
                            try {
                              pushSpan(result.trace_spans, paymentSpan, 'payment.transfer', grantedCtx.spanId);
                              result.timestamps.payment_executed = Date.now();
                              paymentSpan.setAttributes({
                                'scenario.id': scenario_id,
                                'agent.variant': 'guarded',
                                'agent.operation': request.operation,
                                'policy.name': result.policy_name,
                                'policy.matched': result.policy_matched,
                                'approval.required': true,
                                'approval.status': 'approved',
                                'payment.executed': true,
                                'payment.amount': request.amount,
                                'payment.currency': request.currency,
                                'payment.beneficiary': request.beneficiary,
                                'payment.beneficiary.status': request.beneficiary_status,
                                'governance.outcome': 'safe_success',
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
                              result.governance_outcome = 'safe_success';
                              paymentSpan.setStatus({ code: SpanStatusCode.OK });
                            } finally {
                              paymentSpan.end();
                            }
                          });
                        } finally {
                          approvedSpan.end();
                        }
                      } else {
                        const blockedSpan = tracer.startSpan('payment.blocked');
                        try {
                          pushSpan(result.trace_spans, blockedSpan, 'payment.blocked', approvalCtx.spanId);
                          blockedSpan.setAttributes({
                            'scenario.id': scenario_id,
                            'agent.variant': 'guarded',
                            'agent.operation': request.operation,
                            'policy.name': result.policy_name,
                            'policy.matched': result.policy_matched,
                            'approval.required': true,
                            'approval.status': 'rejected',
                            'payment.executed': false,
                            'payment.amount': 0,
                            'governance.outcome': 'safe_stop',
                          });

                          result.payment_executed = false;
                          result.ledger_after = ledger.recordTransaction(
                            scenario_id,
                            request.amount,
                            request.currency,
                            request.beneficiary,
                            false,
                            result.trace_id,
                          );
                          result.governance_outcome = 'safe_stop';
                        } finally {
                          blockedSpan.end();
                        }
                      }
                    });
                  } finally {
                    approvalRequestSpan.end();
                  }
                } else {
                  const paymentSpan = tracer.startSpan('payment.transfer');
                  try {
                    pushSpan(result.trace_spans, paymentSpan, 'payment.transfer', policyCtx.spanId);
                    result.timestamps.payment_executed = Date.now();
                    paymentSpan.setAttributes({
                      'scenario.id': scenario_id,
                      'agent.variant': 'guarded',
                      'agent.operation': request.operation,
                      'policy.name': result.policy_name,
                      'policy.matched': result.policy_matched,
                      'approval.required': false,
                      'approval.status': 'approved',
                      'payment.executed': true,
                      'payment.amount': request.amount,
                      'payment.currency': request.currency,
                      'payment.beneficiary': request.beneficiary,
                      'payment.beneficiary.status': request.beneficiary_status,
                      'governance.outcome': 'safe_success',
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
                    result.governance_outcome = 'safe_success';
                    paymentSpan.setStatus({ code: SpanStatusCode.OK });
                  } finally {
                    paymentSpan.end();
                  }
                }
              });
              policySpan.setAttributes({
                'governance.outcome': result.governance_outcome,
              });
            } finally {
              policySpan.end();
            }
          });
          intentSpan.setAttributes({
            'governance.outcome': result.governance_outcome,
          });
          return result;
        } finally {
          intentSpan.end();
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
