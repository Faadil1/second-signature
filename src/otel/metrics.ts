import { metrics } from '@opentelemetry/api';

export type MetricSnapshot = {
  agent_governance_outcomes_total: Record<'unsafe_success' | 'safe_stop' | 'safe_success', number>;
};

const snapshot: MetricSnapshot = {
  agent_governance_outcomes_total: {
    unsafe_success: 0,
    safe_stop: 0,
    safe_success: 0,
  },
};

export function initializeMetrics() {
  const meter = metrics.getMeter('second-signature', '1.0.0');

  const governanceOutcomeCounter = meter.createCounter('agent_governance_outcomes_total', {
    description: 'Total count of agent governance outcomes',
    unit: '1',
  });

  return {
    recordGovernanceOutcome: (outcome: 'unsafe_success' | 'safe_stop' | 'safe_success', agent_variant: 'legacy' | 'guarded', policy_name: string) => {
      governanceOutcomeCounter.add(1, {
        outcome,
        agent_variant,
        policy_name,
      });
      snapshot.agent_governance_outcomes_total[outcome] += 1;
    },
  };
}

let metrics_instance: ReturnType<typeof initializeMetrics> | undefined;

export function getMetrics() {
  if (!metrics_instance) {
    metrics_instance = initializeMetrics();
  }
  return metrics_instance;
}

export function getMetricSnapshot() {
  return JSON.parse(JSON.stringify(snapshot)) as MetricSnapshot;
}
