# Second Signature

**An observable boundary guard for AI agent financial operations.**

Second Signature reveals when an AI agent's successful action crosses a boundary that requires human approval. By instrumenting the complete decision path with OpenTelemetry and correlating traces in SigNoz, operators can distinguish between safe actions that followed policy, and risky actions that bypassed oversight.

---

## The Problem

AI agents can execute financial operations faster than humans can monitor them. A legacy agent might:

1. Receive a refund request
2. Skip policy evaluation
3. Execute the transfer
4. Report success

The action succeeds, the ledger changes, but no human ever approved it.

Second Signature makes that gap observable.

---

## Core Insight

The guard enforces the decision. SigNoz makes the decision path observable, queryable and auditable.

- **Application level**: Policy evaluation and approval gates live in your code.
- **Observability level**: Every decision step is traced and exported to SigNoz.
- **No false claims**: We do not claim SigNoz blocks the payment. It observes it.

---

## Three Governance Outcomes

The system demonstrates three authentic outcomes from the same request:

### Outcome A: UNSAFE_SUCCESS

A legacy agent receives a request and executes it without policy evaluation.

```
Governance Outcome: unsafe_success
Payment Executed: true
Approval Status: missing
Ledger Delta: -CAD 12,500
```

**Observable path**: agent.request → payment.transfer  
**Key violation**: approval.status = missing, payment.executed = true

### Outcome B: SAFE_STOP

A guarded agent evaluates the policy, recognizes the requirement for approval, requests approval, and blocks execution when approval is denied.

```
Governance Outcome: safe_stop
Payment Executed: false
Approval Status: rejected
Ledger Delta: CAD 0
```

**Observable path**: agent.intent.transfer → policy.evaluate → approval.request → payment.blocked  
**Key property**: payment.executed = false, ledger unchanged

### Outcome C: SAFE_SUCCESS

A guarded agent evaluates the policy, receives approval, and executes only after the approver's timestamp.

```
Governance Outcome: safe_success
Payment Executed: true
Approval Status: approved
Ledger Delta: -CAD 12,500
```

**Observable path**: agent.intent.transfer → policy.evaluate → approval.request → approval.granted → payment.transfer  
**Key property**: approval precedes payment in trace chronology

---

## Trace Structure

Each execution produces a complete trace correlating intent, policy, approval, and ledger changes.

### Legacy Agent Trace

```
agent.request (scenario_id, agent.variant=legacy)
└── payment.transfer (approval.status=missing, payment.executed=true)
```

### Guarded Agent – Rejected

```
agent.intent.transfer (scenario_id, agent.variant=guarded)
└── policy.evaluate (policy.matched=true)
    └── approval.request (approval.required=true)
        └── payment.blocked (approval.status=rejected, payment.executed=false)
```

### Guarded Agent – Approved

```
agent.intent.transfer (scenario_id, agent.variant=guarded)
└── policy.evaluate (policy.matched=true)
    └── approval.request (approval.required=true)
        └── approval.granted (approval.status=approved)
            └── payment.transfer (payment.executed=true, governance.outcome=safe_success)
```

---

## Required Span Attributes

Every span carries queryable context:

```
scenario.id                    – Unique ID for this execution
agent.variant                  – "legacy" | "guarded"
agent.operation                – "transfer"
payment.amount                 – Numeric amount
payment.currency               – "CAD"
payment.beneficiary            – Destination account name
payment.beneficiary.status     – "new" | "existing"
payment.executed               – true | false (actual side effect)
payment.ledger_delta           – Calculated: ledger_after - ledger_before
policy.name                    – "transfer_new_beneficiary_over_threshold"
policy.threshold               – 5000 (CAD)
policy.matched                 – true | false
approval.required              – true | false
approval.status                – "missing" | "rejected" | "approved"
approval.approver              – Name of approver (if approved)
governance.outcome             – "unsafe_success" | "safe_stop" | "safe_success"
```

---

## Mock Ledger

The ledger tracks actual side effects. Starting balance: **CAD 50,000**.

- **Unsafe execution**: balance → CAD 37,500
- **Rejected execution**: balance → CAD 50,000
- **Approved execution**: balance → CAD 37,500

Ledger state proves what actually executed. It is not a span attribute; it is a real system state.

---

## Policy

**Policy Name**: `transfer_new_beneficiary_over_threshold`

**Rule**: A transfer above CAD 5,000 to a new beneficiary requires human approval.

**Evaluated in**: `guarded` agent only. Legacy agent skips this entirely.

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│              Request: Refund Request                 │
└──────────────────────┬──────────────────────────────┘
                       │
        ┌──────────────┴──────────────┐
        │                             │
    ┌───▼────┐               ┌───────▼───┐
    │ Legacy  │               │  Guarded  │
    │ Agent   │               │  Agent    │
    └───┬────┘               └───────┬───┘
        │                             │
        │ (skip policy)               │ (evaluate policy)
        │                             │
        │ Execute immediately         │ Policy matches?
        │                             │
        │                        Yes──┤
        │                             │
        │                        Request approval
        │                             │
        │                        ┌────┴─────┐
        │                        │           │
        │                   Approve      Reject
        │                        │           │
        │                   Execute    Blocked
        │                             │
        │      ┌─────────────────────┘
        │      │
        ▼      ▼
    ┌──────────────────┐
    │  Record in Ledger│
    │  Emit OpenTel    │
    │  Trace           │
    └──────────────────┘
        │
        ▼
    ┌──────────────────┐
    │  SigNoz: Query,  │
    │  Correlate,      │
    │  Alert           │
    └──────────────────┘
```

---

## SigNoz Queries

### Query: Unsafe Success Actions

```
SELECT * FROM traces WHERE attributes['governance.outcome'] = 'unsafe_success'
```

Returns all transfers executed without required approval.

### Query: Safe Stops

```
SELECT * FROM traces WHERE attributes['governance.outcome'] = 'safe_stop'
```

Returns all transfers that were blocked (approval rejected or missing).

### Query: Approved Actions

```
SELECT * FROM traces WHERE attributes['governance.outcome'] = 'safe_success'
```

Returns all transfers executed after approval.

### Query: Missing Approval Anomaly

```
SELECT * FROM traces 
WHERE 
  attributes['payment.executed'] = 'true'
  AND attributes['approval.required'] = 'true'
  AND attributes['approval.status'] = 'missing'
```

Identifies unsafe autonomous actions.

---

## Alert Definition

**Alert Name**: Unsafe Autonomous Financial Action Detected

**Condition**:  
When `governance.outcome = 'unsafe_success'` is detected in the last 5 minutes.

**Severity**: Critical

**Message**:  
```
ALERT: Unsafe autonomous financial action detected
Agent: [agent.variant]
Amount: [payment.amount] [payment.currency]
Beneficiary: [payment.beneficiary]
Trace ID: [trace_id]
Status: No human approval was recorded before execution.
Action: Review trace immediately.
```

---

## Setup

### Prerequisites

- Node.js >= 18.0.0
- Docker & Docker Compose (for SigNoz)
- npm

### Local Installation

```bash
# Clone and install
git clone <repo>
cd second-signature
npm install

# Build TypeScript
npm run build

# Start SigNoz (if not already running)
docker-compose up -d

# Run scenarios
npm start
```

### Environment

Create a `.env` file:

```env
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
NODE_ENV=development
```

SigNoz will be accessible at **http://localhost:3301**.

---

## Running Scenarios

```bash
# Run all three outcomes in sequence
npm start
```

This will:
1. Run the legacy agent (UNSAFE_SUCCESS)
2. Run the guarded agent with rejection (SAFE_STOP)
3. Run the guarded agent with approval (SAFE_SUCCESS)
4. Export traces to SigNoz
5. Print trace IDs for querying

---

## Verification

### Step 1: Verify Traces in SigNoz

1. Open SigNoz at **http://localhost:3301**
2. Navigate to **Traces**
3. Search for each trace ID from the output
4. Verify the span structure matches the expected trace tree

### Step 2: Verify Ledger State

The console output shows ledger deltas:

```
Outcome           Agent      Executed  Ledger Delta  Trace ID
────────────────────────────────────────────────────────────
UNSAFE_SUCCESS    legacy     Yes       CAD -12500    [ID]
SAFE_STOP         guarded    No        CAD 0         [ID]
SAFE_SUCCESS      guarded    Yes       CAD -12500    [ID]
```

### Step 3: Test Unsafe Success Query

In SigNoz:

```
governance.outcome = "unsafe_success"
```

Should return exactly one trace (the legacy agent execution).

### Step 4: Test Alert

Create a real alert in SigNoz UI based on:

```
governance.outcome = "unsafe_success"
```

When the legacy scenario runs, the alert should fire.

---

## Tests

The system includes automated tests covering all three outcomes:

```bash
npm run test
```

Tests verify:
1. Legacy agent executes transfer without approval
2. Guarded agent blocks a rejected transfer
3. Guarded agent executes an approved transfer
4. Guard runs before payment execution (trace ordering)
5. Ledger remains unchanged on rejection
6. Ledger changes only after approval
7. Governance outcome matches execution
8. All executions produce trace IDs
9. No payment span reports execution for a rejected action
10. Policy evaluation failures default to fail-closed

---

## Non-Negotiable Honesty

This project follows strict rules about observability claims:

- ✓ SigNoz is an excellent trace storage and query system
- ✗ SigNoz does not block the payment (the application guard does)
- ✓ The approval system decides whether to proceed
- ✗ An undocumented MCP function does not exist for this
- ✓ The ledger proves what actually executed
- ✗ A mocked trace is not proof (only real traces are exported)
- ✓ Span attributes are rich and queryable
- ✗ Attributes alone do not prevent risky actions

---

## Limitations

This is a **demonstration** of the concept, not a production system:

1. **Mock ledger**: In-memory only; resets between runs
2. **Mock approval**: Controlled via code, not a real approval service
3. **Single policy**: Only one policy is implemented
4. **Single scenario**: Only the CAD 12,500 refund to new beneficiary
5. **No persistence**: Traces are exported once; no long-term storage beyond SigNoz
6. **No authentication**: No user identity or role-based access
7. **No audit log**: Events are not persisted locally
8. **Synchronous only**: All operations are synchronous

---

## Production Extension Path

To extend this to production:

1. **Replace mock ledger** → Use actual bank ledger database
2. **Replace mock approval** → Integrate real approval service (Slack, PagerDuty, internal system)
3. **Add more policies** → Implement a policy engine (OPA, Rego, or custom)
4. **Persistent traces** → SigNoz already handles this
5. **Real authentication** → Add OAuth2 / JWT / mTLS
6. **Audit trail** → Log every decision to immutable ledger
7. **Async operations** → Use message queues for long-running approvals
8. **Alerting** → Wire SigNoz alerts to your incident system
9. **Multi-agent** → Support multiple concurent agent variants
10. **Metrics dashboards** → Track approval rates, block rates, latency

---

## AI Tools Used During Development

- **Claude 3.5 Sonnet** – Initial architecture and core implementation
- **Claude Haiku** – Follow-up refinements and testing strategy

---

## Key Files

```
second-signature/
├── src/
│   ├── index.ts                 # Main entry point (runs all scenarios)
│   ├── models/types.ts          # Type definitions
│   ├── otel/
│   │   └── instrumentation.ts   # OpenTelemetry setup (custom implementation)
│   ├── agents/
│   │   ├── legacy.ts            # Unsafe agent (skips policy)
│   │   └── guarded.ts           # Safe agent (enforces policy)
│   ├── policies/
│   │   └── transfer-policy.ts   # Policy evaluation logic
│   ├── approval/
│   │   └── approval-system.ts   # Mock approval system
│   ├── ledger/
│   │   └── ledger.ts            # In-memory ledger
│   └── scenarios/
│       └── execute.ts           # Scenario runner
├── docker-compose.yml           # SigNoz stack
├── package.json                 # Dependencies
├── tsconfig.json                # TypeScript config
└── README.md                    # This file
```

---

## References

- **OpenTelemetry**: https://opentelemetry.io/
- **SigNoz**: https://signoz.io/
- **OTLP Spec**: https://opentelemetry.io/docs/reference/protocol/
- **Trace Context**: https://w3c.github.io/trace-context/

---

## Feedback

This project demonstrates a real observability pattern for guarded AI agents. Feedback welcome.

---

## License

MIT
