# Setting Up SigNoz for Second Signature

## Option 1: Docker Compose (Recommended on Linux/Mac)

```bash
cd second-signature
docker compose up -d
```

The docker-compose.yml includes:
- **Collector**: Receives OTLP traces/metrics on ports 4317 (gRPC) and 4318 (HTTP)
- **Frontend**: http://localhost:3301
- **Backend Services**: Query service, ClickHouse, PostgreSQL

## Option 2: SigNoz Cloud

1. Sign up at https://signoz.io
2. Create an ingestion key
3. Set environment variables:
   ```
   OTEL_EXPORTER_OTLP_ENDPOINT=https://ingest.signoz.cloud:443
   OTEL_EXPORTER_OTLP_HEADERS=signoz-ingestion-key=<your-key>
   ```

## Option 3: Manual Local Installation

Download SigNoz from https://github.com/SigNoz/signoz/releases and follow their setup instructions.

## Verification

### 1. Check SigNoz is Running
- Navigate to http://localhost:3301 (Docker) or your SigNoz instance
- You should see the SigNoz dashboard

### 2. Run the Application
```bash
npm run build
npm start
```

Or for development:
```bash
npm run dev
```

This will run three scenarios:
- **OUTCOME A**: Legacy agent (unsafe_success) - transfer executes without approval
- **OUTCOME B**: Guarded agent rejected (safe_stop) - transfer blocked
- **OUTCOME C**: Guarded agent approved (safe_success) - transfer executes with approval

### 3. Verify Traces in SigNoz
1. Go to **Services** → should see "second-signature"
2. Go to **Traces** → filter by governance_outcome to see all three outcomes
3. Check **Metrics** → agent_governance_outcomes_total should have 3 increments

## Expected Trace Attributes

Each trace should include:

```
service.name = second-signature
deployment.environment = hackathon

governance.outcome = unsafe_success | safe_stop | safe_success
agent.variant = legacy | guarded
payment.executed = true | false
approval.required = true | false
approval.status = missing | rejected | approved
payment.ledger.before = 50000
payment.ledger.after = (50000 - amount) or 50000
```

## Troubleshooting

**Traces not appearing:**
1. Check OTEL_EXPORTER_OTLP_ENDPOINT is correct
2. Verify SigNoz is running: `curl http://localhost:4318/`
3. Check application console for export errors
4. Increase log verbosity with `DEBUG=otel*`

**Metrics not appearing:**
1. Verify metric export endpoint is correct
2. Check ClickHouse is running (in Docker) and has data
3. Metrics are exported every 5 seconds; wait a few seconds after running scenarios
4. Verify metric reader is initializing in logs

**Authentication errors:**
1. Verify OTEL_EXPORTER_OTLP_HEADERS format: `key1=value1,key2=value2`
2. Check API key is correct for SigNoz Cloud
3. Ensure headers are being passed correctly to exporter
