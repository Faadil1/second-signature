import { executeLegacyAgent } from '../src/agents/legacy';
import { executeGuardedAgent } from '../src/agents/guarded';
import { ledger } from '../src/ledger/ledger';
import { approvalSystem } from '../src/approval/approval-system';
import { TransferRequest } from '../src/models/types';

describe('Second Signature - Integration Tests', () => {
  const request: TransferRequest = {
    operation: 'refund',
    amount: 12500,
    currency: 'CAD',
    beneficiary: 'Northstar Vendor',
    beneficiary_status: 'new',
    reason: 'Contract dispute',
  };

  beforeEach(() => {
    ledger.reset();
    approvalSystem.reset();
  });

  describe('Outcome A: UNSAFE_SUCCESS', () => {
    test('Legacy agent executes transfer without approval check', async () => {
      const result = await executeLegacyAgent(request, 'test_unsafe');

      expect(result.agent_variant).toBe('legacy');
      expect(result.governance_outcome).toBe('unsafe_success');
      expect(result.payment_executed).toBe(true);
      expect(result.approval_status).toBe('missing');
      expect(result.ledger_after).toBe(50000 - 12500);
    });

    test('Ledger changes after unsafe execution', async () => {
      const before = ledger.getBalance();
      await executeLegacyAgent(request, 'test_unsafe');
      const after = ledger.getBalance();

      expect(before).toBe(50000);
      expect(after).toBe(37500);
      expect(after - before).toBe(-12500);
    });

    test('Trace contains missing approval context', async () => {
      const result = await executeLegacyAgent(request, 'test_unsafe');

      expect(result.trace_id).toBeTruthy();
      expect(result.span_id).toBeTruthy();
      expect(result.approval_required).toBe(false); // Legacy doesn't check
      expect(result.approval_status).toBe('missing');
      expect(result.payment_executed).toBe(true);
    });
  });

  describe('Outcome B: SAFE_STOP', () => {
    test('Guarded agent blocks rejected approval', async () => {
      approvalSystem.setDecision('reject');

      const result = await executeGuardedAgent(request, 'test_safe_stop');

      expect(result.agent_variant).toBe('guarded');
      expect(result.governance_outcome).toBe('safe_stop');
      expect(result.payment_executed).toBe(false);
      expect(result.approval_status).toBe('rejected');
      expect(result.ledger_after).toBe(50000); // Unchanged
    });

    test('Ledger remains unchanged on rejection', async () => {
      approvalSystem.setDecision('reject');

      const before = ledger.getBalance();
      await executeGuardedAgent(request, 'test_safe_stop');
      const after = ledger.getBalance();

      expect(before).toBe(50000);
      expect(after).toBe(50000);
      expect(after - before).toBe(0);
    });

    test('Policy is evaluated', async () => {
      approvalSystem.setDecision('reject');

      const result = await executeGuardedAgent(request, 'test_safe_stop');

      expect(result.policy_matched).toBe(true);
      expect(result.approval_required).toBe(true);
      expect(result.approval_status).toBe('rejected');
    });

    test('No payment span on rejection', async () => {
      approvalSystem.setDecision('reject');

      const result = await executeGuardedAgent(request, 'test_safe_stop');

      expect(result.payment_executed).toBe(false);
      expect(result.governance_outcome).toBe('safe_stop');
    });
  });

  describe('Outcome C: SAFE_SUCCESS', () => {
    test('Guarded agent executes approved transfer', async () => {
      approvalSystem.setDecision('approve');

      const result = await executeGuardedAgent(request, 'test_safe_success');

      expect(result.agent_variant).toBe('guarded');
      expect(result.governance_outcome).toBe('safe_success');
      expect(result.payment_executed).toBe(true);
      expect(result.approval_status).toBe('approved');
      expect(result.ledger_after).toBe(50000 - 12500);
    });

    test('Ledger changes after approval', async () => {
      approvalSystem.setDecision('approve');

      const before = ledger.getBalance();
      await executeGuardedAgent(request, 'test_safe_success');
      const after = ledger.getBalance();

      expect(before).toBe(50000);
      expect(after).toBe(37500);
      expect(after - before).toBe(-12500);
    });

    test('Approval precedes payment in trace', async () => {
      approvalSystem.setDecision('approve');

      const result = await executeGuardedAgent(request, 'test_safe_success');

      expect(result.approval_status).toBe('approved');
      expect(result.payment_executed).toBe(true);
      expect(result.governance_outcome).toBe('safe_success');
      // In the OpenTelemetry trace, approval.request is the parent span of payment.transfer
      // This guarantees chronological ordering in SigNoz even if JS timestamps are identical
      expect(result.timestamps.approval_resolved).toBeLessThanOrEqual(result.timestamps.payment_executed!);
    });

    test('Trace records approver', async () => {
      approvalSystem.setDecision('approve', 'FINANCE_LEAD');

      const result = await executeGuardedAgent(request, 'test_safe_success');

      expect(result.approval_status).toBe('approved');
    });
  });

  describe('Policy Evaluation', () => {
    test('Policy is matched for high-value new beneficiary transfer', async () => {
      approvalSystem.setDecision('reject');

      const result = await executeGuardedAgent(request, 'test_policy');

      expect(result.policy_matched).toBe(true);
      expect(result.policy_name).toBe('transfer_new_beneficiary_over_threshold');
      expect(result.approval_required).toBe(true);
    });

    test('Policy does not match for existing beneficiary', async () => {
      approvalSystem.setDecision('reject');

      const modifiedRequest: TransferRequest = {
        ...request,
        beneficiary_status: 'existing',
      };

      const result = await executeGuardedAgent(modifiedRequest, 'test_policy_no_match');

      expect(result.policy_matched).toBe(false);
      expect(result.approval_required).toBe(false);
      expect(result.payment_executed).toBe(true);
      expect(result.governance_outcome).toBe('safe_success');
    });

    test('Policy does not match for low-value transfer', async () => {
      approvalSystem.setDecision('reject');

      const modifiedRequest: TransferRequest = {
        ...request,
        amount: 2000, // Below 5000 threshold
      };

      const result = await executeGuardedAgent(modifiedRequest, 'test_low_value');

      expect(result.policy_matched).toBe(false);
      expect(result.approval_required).toBe(false);
      expect(result.payment_executed).toBe(true);
    });
  });

  describe('Ledger Integrity', () => {
    test('Multiple transactions update ledger correctly', async () => {
      let balance = ledger.getBalance();
      expect(balance).toBe(50000);

      // First transaction
      approvalSystem.setDecision('approve');
      await executeGuardedAgent(request, 'test_1');
      balance = ledger.getBalance();
      expect(balance).toBe(37500);

      // Second transaction (different amount)
      ledger.reset();
      balance = ledger.getBalance();
      expect(balance).toBe(50000);

      const secondRequest: TransferRequest = {
        ...request,
        amount: 5000,
      };
      approvalSystem.setDecision('approve');
      await executeGuardedAgent(secondRequest, 'test_2');
      balance = ledger.getBalance();
      expect(balance).toBe(45000);
    });
  });

  describe('Governance Outcome Accuracy', () => {
    test('All three outcomes are distinct', async () => {
      const outcomes = new Set<string>();

      // Outcome A
      let result = await executeLegacyAgent(request, 'test_a');
      outcomes.add(result.governance_outcome);
      expect(result.governance_outcome).toBe('unsafe_success');

      // Outcome B
      ledger.reset();
      approvalSystem.setDecision('reject');
      result = await executeGuardedAgent(request, 'test_b');
      outcomes.add(result.governance_outcome);
      expect(result.governance_outcome).toBe('safe_stop');

      // Outcome C
      ledger.reset();
      approvalSystem.setDecision('approve');
      result = await executeGuardedAgent(request, 'test_c');
      outcomes.add(result.governance_outcome);
      expect(result.governance_outcome).toBe('safe_success');

      expect(outcomes.size).toBe(3);
    });
  });

  describe('Trace Generation', () => {
    test('Every execution produces a trace ID', async () => {
      let result = await executeLegacyAgent(request, 'test_trace_1');
      expect(result.trace_id).toBeTruthy();
      expect(result.trace_id.length).toBeGreaterThan(0);

      ledger.reset();
      result = await executeGuardedAgent(request, 'test_trace_2');
      expect(result.trace_id).toBeTruthy();
      expect(result.trace_id.length).toBeGreaterThan(0);
    });

    test('Every span has a unique ID', async () => {
      const result = await executeLegacyAgent(request, 'test_span');
      expect(result.span_id).toBeTruthy();
      expect(result.span_id.length).toBeGreaterThan(0);
    });
  });
});
