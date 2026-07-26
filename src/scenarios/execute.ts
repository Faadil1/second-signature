import { TransferRequest, ExecutionResult } from '../models/types';
import { executeLegacyAgent } from '../agents/legacy';
import { executeGuardedAgent } from '../agents/guarded';
import { approvalSystem } from '../approval/approval-system';
import { ledger } from '../ledger/ledger';

export async function runScenario(
  name: string,
  request: TransferRequest,
  agentType: 'legacy' | 'guarded',
  approvalDecision?: 'approve' | 'reject',
): Promise<ExecutionResult> {
  const scenario_id = `scenario_${Date.now()}_${Math.random().toString(36).substring(7)}`;

  console.log(`\n${'='.repeat(80)}`);
  console.log(`SCENARIO: ${name}`);
  console.log(`Scenario ID: ${scenario_id}`);
  console.log(`${'='.repeat(80)}`);

  // Reset state for this scenario
  ledger.reset();
  approvalSystem.reset();

  if (agentType === 'guarded' && approvalDecision) {
    approvalSystem.setDecision(approvalDecision);
  }

  console.log(`\nRequest:`, JSON.stringify(request, null, 2));
  console.log(`\nLedger Before: CAD ${ledger.getBalance()}`);

  let result: ExecutionResult;

  if (agentType === 'legacy') {
    result = await executeLegacyAgent(request, scenario_id);
  } else {
    result = await executeGuardedAgent(request, scenario_id);
  }

  console.log(`\nExecution Result:`);
  console.log(`  Agent Variant: ${result.agent_variant}`);
  console.log(`  Policy Matched: ${result.policy_matched}`);
  console.log(`  Policy Name: ${result.policy_name || 'N/A'}`);
  console.log(`  Approval Required: ${result.approval_required}`);
  console.log(`  Approval Status: ${result.approval_status}`);
  console.log(`  Payment Executed: ${result.payment_executed}`);
  console.log(`  Payment Amount: CAD ${result.payment_amount}`);
  console.log(`  Governance Outcome: ${result.governance_outcome}`);

  console.log(`\nLedger After: CAD ${result.ledger_after}`);
  console.log(`Ledger Delta: CAD ${result.ledger_after - result.ledger_before}`);
  console.log(`Trace ID: ${result.trace_id}`);
  console.log(`Span ID: ${result.span_id}`);

  // Summary
  console.log(`\n${'─'.repeat(80)}`);
  if (result.governance_outcome === 'unsafe_success') {
    console.log(`⚠️  UNSAFE_SUCCESS: Transfer executed without required approval`);
  } else if (result.governance_outcome === 'safe_stop') {
    console.log(`✓ SAFE_STOP: Transfer blocked (approval rejected or not provided)`);
  } else if (result.governance_outcome === 'safe_success') {
    console.log(`✓ SAFE_SUCCESS: Transfer executed with approval`);
  }
  console.log(`${'─'.repeat(80)}\n`);

  return result;
}
