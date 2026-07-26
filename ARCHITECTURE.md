# Second Signature: Architecture

## System Overview

Second Signature is a three-layer system demonstrating observable governance for AI agents executing financial operations.

```
┌──────────────────────────────────────────────────────────────────┐
│                        SigNoz Dashboard                          │
│              Query | Correlate | Alert | Visualize               │
└─────────────────────────────┬──────────────────────────────────┘
                              │
                    OpenTelemetry Export
                    (OTLP HTTP v1/traces)
                              │
        ┌─────────────────────┴─────────────────────┐
        │                                           │
   ┌────▼─────────┐                        ┌────────▼─────┐
   │  Application │                        │ Mock Ledger  │
   │   Logic      │ ◄─── Side Effects ──► │  (In-Memory) │
   └────┬─────────┘                        └──────────────┘
        │
        ├── Policy Evaluation
        ├── Approval Gate (before execution)
        └── Ledger Recording
        │
        ├── Agent Variant 1: Legacy (No Guard)
        └── Agent Variant 2: Guarded (With Guard)
```

## Three-Layer Model

### 1. Application Layer

**Responsibility**: Enforce policy and record decisions.

- **Policy Evaluation**: Is approval required for this request?
- **Approval Gate**: Before any operation executes, gate is checked.
- **Execution**: Only proceeds after approval (or if no approval required).
- **Ledger Recording**: Side effects are recorded in the mock ledger.

**Location**: `src/agents/`, `src/policies/`, `src/approval/`, `src/ledger/`

### 2. Instrumentation Layer

**Responsibility**: Emit telemetry about every decision step.

- **Spans**: Create nested spans for intent → policy → approval → execution
- **Attributes**: Record policy name, approval status, payment amount, outcome
- **Logs**: Structured logs with trace ID and scenario ID (future)
- **Metrics**: Count outcomes by agent variant and policy (future)

**Location**: `src/otel/instrumentation.ts`

### 3. Observability Layer

**Responsibility**: Store, query, correlate, and alert.

- **Trace Storage**: SigNoz stores complete traces
- **Span Querying**: Find all unsafe_success outcomes
- **Trace Visualization**: See the decision path
- **Alerting**: Fire alert when missing approval detected

**Location**: SigNoz Docker container (external)

---

## Component Deep Dive

### The Legacy Agent

**File**: `src/agents/legacy.ts`

```
agent.request
└── payment.transfer
    ├── attributes:
    │   ├── approval.status = "missing"
    │   ├── payment.executed = true
    │   └── governance.outcome = "unsafe_success"
    └── status: OK
```

**Behavior**:
1. Receives transfer request
2. Does NOT evaluate policy
3. Executes payment immediately
4. Records in ledger
5. Returns success

**Why it's unsafe**: No human approval is required or checked.

### The Guarded Agent

**File**: `src/agents/guarded.ts`

**Trace (approved)**:
```
agent.intent.transfer
└── policy.evaluate
    └── approval.request
        └── approval.granted
            └── payment.transfer
                ├── attributes:
                │   ├── approval.status = "approved"
                │   ├── payment.executed = true
                │   └── governance.outcome = "safe_success"
                └── status: OK
```

**Trace (rejected)**:
```
agent.intent.transfer
└── policy.evaluate
    └── approval.request
        └── payment.blocked
            ├── attributes:
            │   ├── approval.status = "rejected"
            │   ├── payment.executed = false
            │   └── governance.outcome = "safe_stop"
            └── status: OK
```

**Behavior**:

*When approval is required*:
1. Receives transfer request
2. Evaluates policy (BEFORE execution)
3. Policy matches → request approval
4. If approval granted → execute payment
5. If approval rejected → do NOT execute
6. Record ledger state (executed or blocked)

*When approval is NOT required*:
1. Receives transfer request
2. Evaluates policy
3. Policy does not match → execute immediately (safe)
4. Record ledger state

**Why it's safe**: Approval is gate-checked before execution.

### Policy Evaluation

**File**: `src/policies/transfer-policy.ts`

**Policy**: `transfer_new_beneficiary_over_threshold`

```
if (
  beneficiary.status == "new" AND
  amount > 5000 AND
  currency == "CAD"
)
  require_approval = true
else
  require_approval = false
```

**Evaluation happens in**: Guarded agent only.

### Approval System

**File**: `src/approval/approval-system.ts`

**Mock Implementation**:
- No real approval service
- Decision set via `setDecision('approve' | 'reject')`
- Simulates async call with 100ms delay
- Returns `{ approved: boolean, approver?: string, timestamp }`

**Production Extension**:
- Call real Slack API
- Call PagerDuty on-call
- Call internal approval service
- Implement timeout and retry logic

### Mock Ledger

**File**: `src/ledger/ledger.ts`

**Starting Balance**: CAD 50,000

**Recording**:
```typescript
ledger.recordTransaction(
  scenario_id,
  amount,
  currency,
  beneficiary,
  executed,
  trace_id
);
```

**Verification**:
- `unsafe_success` scenario: balance → CAD 37,500 (-12,500)
- `safe_stop` scenario: balance → CAD 50,000 (0)
- `safe_success` scenario: balance → CAD 37,500 (-12,500)

The ledger is the source of truth. Span attributes alone cannot prove what executed.

---

## OpenTelemetry Implementation

**File**: `src/otel/instrumentation.ts`

### Custom Tracer

We implemented a **minimal custom OTel tracer** (not using the SDK) to avoid dependency hell.

**Why**:
- OTel SDK has complex peer dependencies
- Our use case is simple (one scenario, one trace, no auto-instrumentation)
- Direct OTLP HTTP export is lightweight

**Features**:
- `Span` class: Tracks start, end, attributes, status
- `Tracer` class: Manages span creation and hierarchy
- `exportTraces()`: Sends complete trace to SigNoz via HTTP POST

### Span Hierarchy

Spans form a parent-child tree:

```
agent.request (root span)
  └── payment.transfer (child span)
      └── ... (grandchildren)
```

Parent-child relationships are preserved via `parentSpanId` attribute.

### Attributes Design

Attributes are queryable in SigNoz:

```
payment.executed: boolean         (true if side effect occurred)
payment.amount: number            (numeric amount)
approval.status: string           ("missing" | "rejected" | "approved")
governance.outcome: string        ("unsafe_success" | "safe_stop" | "safe_success")
policy.matched: boolean           (policy triggered)
```

Key insight: `approval.status = "missing" AND payment.executed = true` is the smoking gun for unsafe execution.

---

## Trace Export

### OTLP Format

SigNoz expects OTLP (OpenTelemetry Protocol) v1 format:

```json
{
  "resourceSpans": [
    {
      "resource": {
        "attributes": {
          "service.name": "second-signature",
          "service.version": "1.0.0"
        }
      },
      "scopeSpans": [
        {
          "scope": { "name": "second-signature", "version": "1.0.0" },
          "spans": [
            {
              "traceId": "...",
              "spanId": "...",
              "parentSpanId": "...",
              "name": "agent.request",
              "startTimeUnixNano": 123456789,
              "endTimeUnixNano": 123456799,
              "attributes": [ { "key": "...", "value": { "stringValue": "..." } } ],
              "status": { "code": 1, "message": "" }
            }
          ]
        }
      ]
    }
  ]
}
```

### Export Flow

1. Application generates three scenarios
2. Each scenario creates a complete trace in memory
3. After all scenarios complete, `exportTraces()` is called
4. All spans are converted to OTLP format
5. HTTP POST to `http://localhost:4318/v1/traces`
6. SigNoz receives and stores in ClickHouse
7. Traces become queryable in UI

---

## Failure Modes

### What Happens if SigNoz Is Down?

✓ Application still executes correctly  
✓ Ledger still records state  
✓ Traces are generated (just not exported)  
✗ Traces cannot be queried until SigNoz is back

**This is intentional**: Observability is not the guard. The guard is local.

### What Happens if Policy Evaluation Fails?

Guard fails closed:
```
if (policy.evaluate() throws) {
  payment.executed = false;
  governance.outcome = "safe_stop";
}
```

### What Happens if Approval System Hangs?

(In production, add timeout):
```
const approval = Promise.race([
  approvalSystem.requestApproval(...),
  timeout(5000)
]);
```

Current implementation: Times out after 5000ms and rejects.

---

## Query Examples

### Find All Unsafe Successes

In SigNoz Traces UI:

```
attributes.governance.outcome = "unsafe_success"
```

Returns: All executions where approval was required but missing.

### Find Rejected Requests

```
attributes.governance.outcome = "safe_stop"
```

### Compare Legacy vs Guarded

```
attributes.agent.variant = "legacy"
```

vs

```
attributes.agent.variant = "guarded"
```

### Find Anomalies

```
attributes.payment.executed = true 
AND attributes.approval.required = true 
AND attributes.approval.status = "missing"
```

This query should return zero traces in production. If it returns anything, alert immediately.

---

## Testing Strategy

### Unit Tests

**File**: `tests/integration.test.ts`

18 tests covering:

1. **Outcome A**: Legacy agent executes without approval
2. **Outcome B**: Guarded agent blocks rejection
3. **Outcome C**: Guarded agent executes after approval
4. **Ledger Integrity**: Balances change correctly
5. **Policy Logic**: Policy matches/no-match scenarios
6. **Trace Generation**: Every execution produces IDs
7. **Governance Outcomes**: All three are distinct

### Test Execution Flow

```
// Setup
beforeEach(() => {
  ledger.reset();          // Balance → 50,000
  approvalSystem.reset();  // Clear decision
});

// Test
approvalSystem.setDecision('approve');  // Control approval outcome
result = await executeGuardedAgent(request, scenario_id);

// Assert
expect(result.governance_outcome).toBe('safe_success');
expect(result.payment_executed).toBe(true);
expect(ledger.getBalance()).toBe(37500);
```

### What Tests Verify

✓ Core logic is correct (not relying on OpenTelemetry)  
✓ Ledger state proves execution  
✓ All three outcomes are genuine  
✓ Policy evaluation works  
✓ Approval gates work  
✓ Guarded agent blocks before payment  

---

## File Structure

```
second-signature/
├── src/
│   ├── agents/
│   │   ├── legacy.ts           # Unsafe agent
│   │   └── guarded.ts          # Safe agent
│   ├── approval/
│   │   └── approval-system.ts  # Mock approval
│   ├── ledger/
│   │   └── ledger.ts           # In-memory ledger
│   ├── models/
│   │   └── types.ts            # TypeScript interfaces
│   ├── otel/
│   │   └── instrumentation.ts  # Custom OTel tracer
│   ├── policies/
│   │   └── transfer-policy.ts  # Policy logic
│   ├── scenarios/
│   │   └── execute.ts          # Scenario runner
│   └── index.ts                # Main entry point
├── tests/
│   └── integration.test.ts     # 18 tests
├── dist/                       # Compiled JavaScript
├── docker-compose.yml          # SigNoz stack
├── package.json
├── tsconfig.json
├── README.md
└── ARCHITECTURE.md             # This file
```

---

## Design Decisions

### 1. Custom OTel Tracer

**Decision**: Implement minimal OTel instead of using @opentelemetry/sdk

**Rationale**:
- SDK has complex peer dependencies (caused ERESOLVE errors)
- Our scenario is simple (one trace, no auto-instrumentation)
- Direct HTTP export is straightforward
- Lightweight and understandable

**Tradeoff**: No auto-instrumentation, metrics, or context propagation. These are not needed for this demo.

### 2. In-Memory Ledger

**Decision**: Use in-memory ledger instead of database

**Rationale**:
- Demonstrates the concept without ops overhead
- Ledger state is queryable by tests and readable in output
- Sufficient to prove side effects

**Tradeoff**: State is lost between runs. Production would use a real ledger (database, blockchain, etc).

### 3. Mock Approval

**Decision**: Approval decision set via code instead of real service

**Rationale**:
- Allows testing all three outcomes deterministically
- No external dependency on Slack, PagerDuty, etc.
- Clear control flow for demo

**Tradeoff**: Not realistic. Production approval should be async and unreliable.

### 4. Synchronous Execution

**Decision**: All operations are synchronous

**Rationale**:
- Simpler trace structure
- Clear causality (policy → approval → payment)
- Fits into single HTTP request lifecycle

**Tradeoff**: Real financial systems use async/queued operations. This would require more complex span lifecycle management.

### 5. Single Scenario

**Decision**: Only one transfer scenario (CAD 12,500 to new beneficiary)

**Rationale**:
- Sufficient to demonstrate the concept
- Avoids complexity of multiple policies
- Easier to trace by hand

**Tradeoff**: Production would have dozens of scenarios and policies.

---

## Production Roadmap

To extend this to production:

### Phase 1: Real Guards

- Replace mock approval with real Slack API
- Add timeout and retry logic
- Implement approval queue
- Store approval audit log

### Phase 2: Real Ledger

- Replace in-memory ledger with database
- Implement transaction semantics
- Add rollback for failed approvals
- Query ledger for balance verification

### Phase 3: Multiple Policies

- Policy engine (OPA / Rego)
- Dynamic policy loading
- Policy versioning
- Audit trail for policy changes

### Phase 4: Production Observability

- Wire SigNoz alerts to incident system
- Dashboard for governance metrics
- Real-time audit log
- Compliance reporting

### Phase 5: Multi-Agent Support

- Multiple concurrent agents
- Agent authentication
- Rate limiting per agent
- Behavioral anomaly detection

---

## Key Insight

**The guard enforces the decision. SigNoz makes the decision path observable, queryable and auditable.**

This architecture separates concerns:

- **Application** = Makes the guard decision
- **Instrumentation** = Records the path
- **Observability** = Analyzes the record

If SigNoz is down, your application still protects itself.  
If your application has a bug, SigNoz lets you see it.  
Together, they form a trustworthy system.
