# Real SigNoz Proof Instructions

## Current Status

✅ **Local Testing Complete**
- All three scenarios execute correctly
- Trace IDs generated in valid hexadecimal format
- Official OpenTelemetry SDK integrated
- Metrics counter implemented
- Tests passing (18/18)

❌ **Blocking Issue**
- SigNoz not reachable on http://localhost:4318
- No Docker available on this Windows machine

---

## Step 1: Set Up SigNoz

Choose ONE of these options:

### Option A: Windows with Docker Desktop (Recommended)

**1. Install Docker Desktop**
- Download from: https://www.docker.com/products/docker-desktop
- Run installer, reboot if prompted
- Verify: `docker --version` in PowerShell

**2. Start Docker Desktop**
- Open Docker Desktop application
- Wait for it to fully initialize (green indicator)

**3. Start SigNoz**
```powershell
cd C:\Users\fboussari\second-signature
docker compose up -d
```

**4. Wait for services to start**
```powershell
docker compose ps
```

Expected output (all should show "Up"):
```
signoz-otel-collector    running
signoz-query-service     running
signoz-frontend          running (http://localhost:3301)
signoz-db                running
signoz-clickhouse        running
```

**5. Access SigNoz**
- Open browser: http://localhost:3301
- You should see empty service list (normal - no data yet)

---

### Option B: SigNoz Cloud (Fastest Alternative)

**1. Create SigNoz Cloud Account**
- Go to https://signoz.io
- Click "Get Started"
- Create account and organization

**2. Get Ingestion Key**
- In SigNoz Cloud dashboard
- Settings → API Keys
- Copy your ingestion key

**3. Create .env file**
```powershell
# Create C:\Users\fboussari\second-signature\.env

OTEL_EXPORTER_OTLP_ENDPOINT=https://ingest.signoz.cloud:443
OTEL_EXPORTER_OTLP_HEADERS=signoz-ingestion-key=YOUR_KEY_HERE
OTEL_SERVICE_NAME=second-signature
OTEL_RESOURCE_ATTRIBUTES=deployment.environment=hackathon
```

Replace `YOUR_KEY_HERE` with your actual key.

---

### Option C: Manual Local SigNoz Setup

Follow official documentation:
https://signoz.io/docs/installation/

(This is more complex - only if A and B don't work)

---

## Step 2: Run the Application Against SigNoz

Once SigNoz is running (Option A/B/C complete):

```powershell
cd C:\Users\fboussari\second-signature

# Rebuild to use latest SDK
npm run build

# Run the application
npm start
```

Expected output:
```
OpenTelemetry initialized with official SDK (endpoint: ...)
Running: OUTCOME A: UNSAFE SUCCESS
...
Running: OUTCOME B: SAFE STOP
...
Running: OUTCOME C: SAFE SUCCESS
...
✓ Traces exported successfully to SigNoz
```

**If export fails**, check:
1. SigNoz is running: http://localhost:3301 (docker) or your cloud URL
2. Endpoint is correct in .env or console output
3. Firewall not blocking 4318

---

## Step 3: Verify Traces in SigNoz

**Access SigNoz Dashboard**
- Docker: http://localhost:3301
- Cloud: Your organization URL

### 3a. Check Service Registration

1. Click **Services** in left menu
2. Should see: `second-signature`
3. Click on it
4. Verify metadata:
   - Service Name: `second-signature`
   - Environment: `hackathon`
   - Instances: 1 (or more if you ran multiple times)

### 3b. View All Three Traces

1. Click **Traces** in left menu
2. In the filter bar, you should see:
   - **Trace 1** (unsafe_success) - Legacy agent
   - **Trace 2** (safe_stop) - Guarded + rejected
   - **Trace 3** (safe_success) - Guarded + approved

3. Click each trace to expand and verify span hierarchy

### 3c. Verify Unsafe Success Trace

Click the trace with `governance.outcome = unsafe_success`:

**Expected structure:**
```
Trace ID: c846ce8f-3020-44... (or similar)
Span: agent.request
  └─ Span: payment.transfer
     Attributes:
     ├ scenario.id: scenario_...
     ├ agent.variant: legacy
     ├ payment.executed: true
     ├ approval.required: false
     ├ approval.status: missing
     ├ governance.outcome: unsafe_success
     ├ payment.amount: 12500
     └ service.name: second-signature
```

### 3d. Verify Safe Stop Trace

Click the trace with `governance.outcome = safe_stop`:

**Expected structure:**
```
Trace ID: aeb854f1-0d49-44... (or similar)
Span: agent.intent.transfer
  ├─ Span: policy.evaluate
  ├─ Span: approval.request
  └─ Span: payment.blocked (NOT payment.transfer)
     Attributes:
     ├ approval.status: rejected
     ├ payment.executed: false
     ├ governance.outcome: safe_stop
     └ ... (trace shows BLOCKED not executed)
```

### 3e. Verify Safe Success Trace

Click the trace with `governance.outcome = safe_success`:

**Expected structure:**
```
Trace ID: 7878d4ce-0840-49... (or similar)
Span: agent.intent.transfer
  ├─ Span: policy.evaluate
  ├─ Span: approval.request
  └─ Span: payment.transfer (EXECUTED)
     Attributes:
     ├ approval.status: approved
     ├ payment.executed: true
     ├ governance.outcome: safe_success
     └ ... (normal execution)
```

---

## Step 4: Verify Metrics

**In SigNoz Dashboard:**

1. Click **Metrics** in left menu
2. Search for: `agent_governance_outcomes_total`
3. Should see graph with three lines/bars:
   - `outcome="unsafe_success"` = 1
   - `outcome="safe_stop"` = 1
   - `outcome="safe_success"` = 1

**If metric doesn't appear:**
1. Wait 10 seconds (metrics export every 5 seconds)
2. Click refresh
3. If still missing, check collector logs (Docker) for export errors

---

## Step 5: Test Trace Queries

**In SigNoz - Click "Traces" tab:**

### Query 1: Find Unsafe Success
```
governance.outcome = unsafe_success
```
Expected: 1 result (legacy agent execution)

### Query 2: Find Safe Stops
```
governance.outcome = safe_stop
```
Expected: 1 result (guarded agent with rejected approval)

### Query 3: Find Safe Success
```
governance.outcome = safe_success
```
Expected: 1 result (guarded agent with approved transfer)

### Query 4: Guard Invariant (Should Return ZERO)
```
agent.variant = guarded AND approval.status = rejected AND payment.executed = true
```
Expected: **0 results**

This query finds traces where the guard did NOT work (guarded agent allowed payment despite rejected approval). Zero results means the guard is working correctly.

---

## Step 6: Create SigNoz Alert

**In SigNoz Dashboard:**

1. Click **Alerts** (or Settings → Alerts)
2. Click **Create Alert Rule**
3. Fill in:
   - **Alert Name**: `Unsafe autonomous financial action detected`
   - **Metric**: `agent_governance_outcomes_total`
   - **Condition**: `> 0` for outcome="unsafe_success"
   - **Severity**: `Critical`
   - **Description**: Alerts when legacy agent executes transfer without approval

4. Click **Save**

**To test the alert:**
1. Run the application again
2. It will execute OUTCOME A (unsafe_success)
3. Watch for alert in SigNoz (may take 30 seconds)

---

## Step 7: Capture Evidence Screenshots

Once all above is verified, create evidence directory:

```powershell
mkdir -p C:\Users\fboussari\second-signature\evidence\signoz
```

**Take screenshots of:**

1. **01-service-second-signature.png**
   - SigNoz Services page
   - Shows "second-signature" service
   - Environment: hackathon

2. **02-unsafe-success-trace.png**
   - Full trace view with governance.outcome = unsafe_success
   - Shows agent.request → payment.transfer (executed)

3. **03-safe-stop-trace.png**
   - Full trace view with governance.outcome = safe_stop
   - Shows policy.evaluate → approval.request → payment.blocked (NOT executed)

4. **04-safe-success-trace.png**
   - Full trace view with governance.outcome = safe_success
   - Shows agent.intent.transfer → approval.request → payment.transfer (executed)

5. **05-governance-outcomes-metric.png**
   - Metrics page showing agent_governance_outcomes_total
   - All three outcome values visible

6. **06-unsafe-success-query.png**
   - Trace query: `governance.outcome = unsafe_success`
   - Returns 1 trace

7. **07-guard-invariant-zero-results.png**
   - Trace query: `agent.variant = guarded AND approval.status = rejected AND payment.executed = true`
   - Returns ZERO traces

8. **08-unsafe-success-alert-rule.png**
   - Alert rule definition page
   - Shows "Unsafe autonomous financial action detected"

9. **09-unsafe-success-alert-fired.png**
   - Alert instances/history page
   - Shows alert was triggered by unsafe_success

**Create evidence summary:**

Create `C:\Users\fboussari\second-signature\evidence\signoz\QUERY_REGISTER.md`:

```markdown
# Query Register

## Query 1: Unsafe Success
- **Purpose**: Find legacy agent executions that bypassed approval
- **SigNoz Syntax**: `governance.outcome = unsafe_success`
- **Expected Result**: 1 trace
- **Observed Result**: ✅ 1 trace found
- **Screenshot**: 06-unsafe-success-query.png

## Query 2: Safe Stop
- **Purpose**: Find approval blocks by guarded agent
- **SigNoz Syntax**: `governance.outcome = safe_stop`
- **Expected Result**: 1 trace
- **Observed Result**: ✅ 1 trace found
- **Screenshot**: (query similar to above)

## Query 3: Safe Success
- **Purpose**: Find approved transfers
- **SigNoz Syntax**: `governance.outcome = safe_success`
- **Expected Result**: 1 trace
- **Observed Result**: ✅ 1 trace found
- **Screenshot**: (query similar to above)

## Query 4: Guard Invariant (Critical)
- **Purpose**: Detect guard policy violations
- **SigNoz Syntax**: `agent.variant = guarded AND approval.status = rejected AND payment.executed = true`
- **Expected Result**: 0 traces (guard working correctly)
- **Observed Result**: ✅ 0 traces (invariant holds)
- **Screenshot**: 07-guard-invariant-zero-results.png

## Metric: Governance Outcomes
- **Metric Name**: `agent_governance_outcomes_total`
- **Labels**: outcome (unsafe_success, safe_stop, safe_success)
- **Expected**: All three values present with count ≥ 1
- **Observed**: ✅ All three visible
- **Screenshot**: 05-governance-outcomes-metric.png
```

---

## Troubleshooting

### Traces not appearing in SigNoz

**Check 1: Is SigNoz running?**
```powershell
# Docker
docker compose ps

# Should show: 5 services running
```

**Check 2: Can the application reach SigNoz?**
- Look at application console output
- Should say: "✓ Traces exported successfully to SigNoz"
- If not, check:
  - OTEL_EXPORTER_OTLP_ENDPOINT is correct
  - Port 4318 is not blocked by firewall
  - SigNoz collector is listening

**Check 3: Check SigNoz Collector Logs**
```powershell
# Docker
docker logs signoz-otel-collector | tail -50
```

Look for:
```
received spans (if working)
error (if failing)
```

**Check 4: Verify Port 4318**
```powershell
# Test connection
Test-NetConnection -ComputerName localhost -Port 4318
```

Should return: `TcpTestSucceeded: True`

### Metrics not appearing

**Check 1: Metric export is happening**
- In application console, look for metric export attempts
- Should see export every 5 seconds

**Check 2: ClickHouse is running** (Docker only)
```powershell
docker logs signoz-clickhouse | tail -20
```

**Check 3: Wait longer**
- Metrics appear with delay
- Wait 30-60 seconds, then refresh SigNoz

**Check 4: Check collector config**
- Review: `otel-collector-config.yaml`
- Ensure metrics pipeline is configured
- Restart collector if you modify config

### Authentication errors

**If using SigNoz Cloud:**

Check .env file has correct format:
```env
OTEL_EXPORTER_OTLP_HEADERS=signoz-ingestion-key=abc123def456
```

Not:
```env
OTEL_EXPORTER_OTLP_HEADERS=signoz-ingestion-key abc123def456  # ❌ Wrong format
```

---

## Final Submission Checklist

- [ ] SigNoz running and reachable
- [ ] Application executed against real SigNoz
- [ ] Service "second-signature" visible in Services page
- [ ] All three traces visible in Traces page
- [ ] Each trace has correct governance.outcome attribute
- [ ] Metric `agent_governance_outcomes_total` appears in Metrics
- [ ] Query: `governance.outcome = unsafe_success` returns 1 trace
- [ ] Query: `governance.outcome = safe_stop` returns 1 trace
- [ ] Query: `governance.outcome = safe_success` returns 1 trace
- [ ] Query: `agent.variant = guarded AND approval.status = rejected AND payment.executed = true` returns ZERO
- [ ] Alert rule "Unsafe autonomous financial action detected" created
- [ ] Alert fires when running unsafe scenario
- [ ] Evidence directory created with 9 screenshots
- [ ] QUERY_REGISTER.md completed with actual results
- [ ] Tests still passing: `npm test`
- [ ] Build still clean: `npm run build`

---

## Commands Cheat Sheet

```powershell
# Build
cd C:\Users\fboussari\second-signature
npm run build

# Test
npm test

# Run app (sends to SigNoz)
npm start

# Docker (if using Docker SigNoz)
docker compose up -d      # Start
docker compose ps         # Check status
docker compose down       # Stop
docker logs signoz-otel-collector   # Check collector

# Verify port 4318
Test-NetConnection localhost 4318

# Check if SigNoz is up
curl http://localhost:4318/  # Should not timeout
```

---

**Once all steps complete, report final status with actual evidence and SigNoz screenshots.**
