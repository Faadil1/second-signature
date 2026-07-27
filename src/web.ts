import 'dotenv/config';
import express from 'express';
import path from 'path';
import { initializeOTel, exportTraces } from './otel/instrumentation';
import { getMetrics } from './otel/metrics';
import { runScenario } from './scenarios/execute';

initializeOTel();
getMetrics();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, '../public')));
app.use(express.json());

// API endpoint to run all scenarios and capture results
app.post('/api/scenarios', async (req, res) => {
  try {
    const REQUEST = {
      operation: 'refund' as const,
      amount: 12500,
      currency: 'CAD',
      beneficiary: 'Northstar Vendor',
      beneficiary_status: 'new' as const,
      reason: 'Contract dispute',
    };

    const results = [];

    // OUTCOME A: UNSAFE SUCCESS
    const unsafeResult = await runScenario(
      'OUTCOME A: UNSAFE SUCCESS - Legacy Agent Skips Policy',
      REQUEST,
      'legacy',
    );
    results.push(unsafeResult);

    // OUTCOME B: SAFE STOP
    const safeStopResult = await runScenario(
      'OUTCOME B: SAFE STOP - Guarded Agent Rejects Approval',
      REQUEST,
      'guarded',
      'reject',
    );
    results.push(safeStopResult);

    // OUTCOME C: SAFE SUCCESS
    const safeSuccessResult = await runScenario(
      'OUTCOME C: SAFE SUCCESS - Guarded Agent Approves',
      REQUEST,
      'guarded',
      'approve',
    );
    results.push(safeSuccessResult);

    res.json({ scenarios: results });
  } catch (error) {
    console.error('Error running scenarios:', error);
    res.status(500).json({ error: 'Failed to run scenarios' });
  }
});

// Fallback to serve index.html for SPA routing
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(PORT, () => {
  console.log(`\n${'='.repeat(80)}`);
  console.log(`Second Signature Demo UI running on http://localhost:${PORT}`);
  console.log('Open your browser and navigate to the URL above to see the cinematic demo');
  console.log(`${'='.repeat(80)}\n`);
});
