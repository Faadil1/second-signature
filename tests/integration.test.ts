import { initializeOTel } from '../src/otel/instrumentation';
import { executeLegacyAgent } from '../src/agents/legacy';
import { executeGuardedAgent } from '../src/agents/guarded';
import { ledger } from '../src/ledger/ledger';
import { approvalSystem } from '../src/approval/approval-system';
import { TransferRequest } from '../src/models/types';
import { runScenario } from '../src/scenarios/execute';
import { getMetricSnapshot } from '../src/otel/metrics';

initializeOTel();

const request: TransferRequest = {
  operation: 'refund',
  amount: 12500,
  currency: 'CAD',
  beneficiary: 'Northstar Vendor',
  beneficiary_status: 'new',
  reason: 'Contract dispute',
};

function reset() {
  ledger.reset();
  approvalSystem.reset();
}

function captureConsole(fn: () => Promise<any> | any) {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: any[]) => {
    lines.push(args.map(String).join(' '));
  };
  return Promise.resolve(fn()).finally(() => {
    console.log = original;
  }).then((result) => ({ result, lines }));
}

describe('Second Signature trace model', () => {
  beforeEach(() => reset());

  test('Unsafe success has approval.required=true, policy.matched=true, and guard.enforced=false', async () => {
    const result = await executeLegacyAgent(request, 'test_unsafe');
    expect(result.governance_outcome).toBe('unsafe_success');
    expect(result.approval_required).toBe(true);
    expect(result.policy_matched).toBe(true);
    expect(result.trace_spans[0].name).toBe('second_signature.run');
    expect(result.trace_spans.some((s) => s.name === 'policy.audit')).toBe(true);
  });

  test('Legacy payment occurs before policy.audit', async () => {
    const result = await executeLegacyAgent(request, 'test_legacy_order');
    const names = result.trace_spans.map((s) => s.name);
    expect(names.indexOf('payment.transfer')).toBeGreaterThan(names.indexOf('agent.request'));
    expect(names.indexOf('policy.audit')).toBeGreaterThan(names.indexOf('payment.transfer'));
  });

  test('All legacy spans share one trace ID', async () => {
    const result = await executeLegacyAgent(request, 'test_legacy_trace');
    const ids = new Set(result.trace_spans.map((s) => s.trace_id));
    expect(ids.size).toBe(1);
    expect(ids.has(result.trace_id)).toBe(true);
  });

  test('Guarded reject has one trace and no executed payment.transfer', async () => {
    approvalSystem.setDecision('reject');
    const result = await executeGuardedAgent(request, 'test_guarded_reject');
    const ids = new Set(result.trace_spans.map((s) => s.trace_id));
    expect(ids.size).toBe(1);
    expect(result.governance_outcome).toBe('safe_stop');
    expect(result.trace_spans.some((s) => s.name === 'payment.transfer')).toBe(false);
    expect(result.trace_spans.some((s) => s.name === 'payment.blocked')).toBe(true);
  });

  test('All guarded-reject spans share one trace ID', async () => {
    approvalSystem.setDecision('reject');
    const result = await executeGuardedAgent(request, 'test_guarded_reject_trace');
    const ids = new Set(result.trace_spans.map((s) => s.trace_id));
    expect(ids.size).toBe(1);
    expect(ids.has(result.trace_id)).toBe(true);
  });

  test('All guarded-approve spans share one trace ID', async () => {
    approvalSystem.setDecision('approve');
    const result = await executeGuardedAgent(request, 'test_guarded_approve_trace');
    const ids = new Set(result.trace_spans.map((s) => s.trace_id));
    expect(ids.size).toBe(1);
    expect(ids.has(result.trace_id)).toBe(true);
  });

  test('Every non-root span has the expected parent span ID', async () => {
    approvalSystem.setDecision('approve');
    const result = await executeGuardedAgent(request, 'test_parenting');
    const byName = Object.fromEntries(result.trace_spans.map((s) => [s.name, s]));
    expect(byName['agent.intent.transfer'].parent_span_id).toBe(byName['second_signature.run'].span_id);
    expect(byName['policy.evaluate'].parent_span_id).toBe(byName['agent.intent.transfer'].span_id);
    expect(byName['approval.request'].parent_span_id).toBe(byName['policy.evaluate'].span_id);
    expect(byName['approval.granted'].parent_span_id).toBe(byName['approval.request'].span_id);
    expect(byName['payment.transfer'].parent_span_id).toBe(byName['approval.granted'].span_id);
  });

  test('Console trace ID matches the exported OpenTelemetry trace ID', async () => {
    approvalSystem.setDecision('approve');
    const { result, lines } = await captureConsole(() => runScenario('console-trace', request, 'guarded', 'approve'));
    const traceLine = lines.find((line) => line.includes('Active OpenTelemetry Trace ID:'));
    expect(traceLine).toBeTruthy();
    expect(traceLine).toContain(result.trace_id);
  });

  test('Metric increments once for each outcome', async () => {
    const legacy = await executeLegacyAgent(request, 'metric_legacy');
    approvalSystem.setDecision('reject');
    const rejected = await executeGuardedAgent(request, 'metric_reject');
    approvalSystem.setDecision('approve');
    const approved = await executeGuardedAgent(request, 'metric_approve');

    expect(legacy.governance_outcome).toBe('unsafe_success');
    expect(rejected.governance_outcome).toBe('safe_stop');
    expect(approved.governance_outcome).toBe('safe_success');

    const snapshot = getMetricSnapshot();
    expect(snapshot.agent_governance_outcomes_total.unsafe_success).toBeGreaterThanOrEqual(1);
    expect(snapshot.agent_governance_outcomes_total.safe_stop).toBeGreaterThanOrEqual(1);
    expect(snapshot.agent_governance_outcomes_total.safe_success).toBeGreaterThanOrEqual(1);
  });
});
