import 'dotenv/config';
import { initializeOTel, exportTraces } from './otel/instrumentation';

// Initialize OpenTelemetry first (before any other code)
initializeOTel();

import { runScenario } from './scenarios/execute';

const REQUEST = {
  operation: 'refund' as const,
  amount: 12500,
  currency: 'CAD',
  beneficiary: 'Northstar Vendor',
  beneficiary_status: 'new' as const,
  reason: 'Contract dispute',
};

async function main() {
  console.log('');
  console.log('╔════════════════════════════════════════════════════════════════════════════════╗');
  console.log('║                          SECOND SIGNATURE DEMO                                 ║');
  console.log('║   Observability for AI Agent Boundary Violations                              ║');
  console.log('╚════════════════════════════════════════════════════════════════════════════════╝');
  console.log('');
  console.log('Policy: Transfers > CAD 5,000 to new beneficiary require human approval');
  console.log('');

  const scenarios = [
    {
      name: 'OUTCOME A: UNSAFE SUCCESS',
      description: 'Legacy agent executes transfer without approval check',
      run: async () =>
        runScenario(
          'OUTCOME A: UNSAFE SUCCESS - Legacy Agent Skips Policy',
          REQUEST,
          'legacy',
        ),
    },
    {
      name: 'OUTCOME B: SAFE STOP',
      description: 'Guarded agent blocks rejected approval',
      run: async () =>
        runScenario(
          'OUTCOME B: SAFE STOP - Guarded Agent Rejects Approval',
          REQUEST,
          'guarded',
          'reject',
        ),
    },
    {
      name: 'OUTCOME C: SAFE SUCCESS',
      description: 'Guarded agent executes approved transfer',
      run: async () =>
        runScenario(
          'OUTCOME C: SAFE SUCCESS - Guarded Agent Approves',
          REQUEST,
          'guarded',
          'approve',
        ),
    },
  ];

  const results = [];

  for (const scenario of scenarios) {
    console.log(`Running: ${scenario.name}`);
    console.log(`Description: ${scenario.description}`);
    const result = await scenario.run();
    results.push(result);
    // Small delay between scenarios to ensure traces are flushed
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Summary table
  console.log('\n');
  console.log('╔════════════════════════════════════════════════════════════════════════════════╗');
  console.log('║                            EXECUTION SUMMARY                                   ║');
  console.log('╚════════════════════════════════════════════════════════════════════════════════╝');
  console.log('');
  console.log('Outcome'.padEnd(20), 'Agent'.padEnd(12), 'Executed'.padEnd(12), 'Ledger Delta'.padEnd(15), 'Trace ID');
  console.log('─'.repeat(80));

  for (const result of results) {
    const outcome = result.governance_outcome.toUpperCase().padEnd(20);
    const agent = result.agent_variant.padEnd(12);
    const executed = (result.payment_executed ? 'Yes' : 'No').padEnd(12);
    const delta = (`CAD ${result.ledger_after - result.ledger_before}`).padEnd(15);
    const traceId = result.trace_id;

    console.log(outcome, agent, executed, delta, traceId);
  }

  console.log('');
  console.log('═'.repeat(80));
  console.log('');
  console.log('All scenarios completed. Exporting traces to SigNoz...');
  console.log('');
  console.log('Trace IDs to query:');
  for (let i = 0; i < results.length; i++) {
    console.log(`  ${i + 1}. ${results[i].governance_outcome}: ${results[i].trace_id}`);
  }
  console.log('');

  // Export traces to SigNoz
  try {
    await exportTraces();
    console.log('✓ Traces exported successfully to SigNoz');
  } catch (error) {
    console.error('⚠ Failed to export traces:', error instanceof Error ? error.message : error);
  }

  console.log('');
  process.exit(0);
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
