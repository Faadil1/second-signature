import { NodeSDK } from '@opentelemetry/sdk-node';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';
import { trace as otelTrace, context as otelContext } from '@opentelemetry/api';

let sdk: NodeSDK | undefined;

const OTEL_SERVICE_NAME = process.env.OTEL_SERVICE_NAME || 'second-signature';
const OTEL_EXPORTER_OTLP_ENDPOINT = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318';
const OTEL_EXPORTER_OTLP_HEADERS = process.env.OTEL_EXPORTER_OTLP_HEADERS || '';
const DEPLOYMENT_ENVIRONMENT = process.env.OTEL_RESOURCE_ATTRIBUTES?.includes('deployment.environment')
  ? process.env.OTEL_RESOURCE_ATTRIBUTES.split('=')[1] || 'hackathon'
  : 'hackathon';

const headers: Record<string, string> = {};
if (OTEL_EXPORTER_OTLP_HEADERS) {
  for (const pair of OTEL_EXPORTER_OTLP_HEADERS.split(',')) {
    const [key, value] = pair.split('=');
    if (key && value) headers[key.trim()] = value.trim();
  }
}

export const tracer = otelTrace.getTracer('second-signature', '1.0.0');
export const context = otelContext;

export function initializeOTel() {
  const resource = resourceFromAttributes({
    [SemanticResourceAttributes.SERVICE_NAME]: OTEL_SERVICE_NAME,
    [SemanticResourceAttributes.SERVICE_VERSION]: '1.0.0',
    'deployment.environment': DEPLOYMENT_ENVIRONMENT,
  });

  sdk = new NodeSDK({
    resource,
    traceExporter: new OTLPTraceExporter({
      url: `${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces`,
      headers,
    }),
    metricReader: new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({
        url: `${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/metrics`,
        headers,
      }),
    }),
  });

  sdk.start();
  console.log(`OpenTelemetry initialized with official SDK (endpoint: ${OTEL_EXPORTER_OTLP_ENDPOINT})`);

  process.on('SIGTERM', () => {
    sdk
      ?.shutdown()
      .then(() => console.log('? OpenTelemetry SDK shutdown gracefully'))
      .catch((err) => console.error('Failed to shutdown OpenTelemetry:', err))
      .finally(() => process.exit(0));
  });
}

export async function exportTraces(): Promise<void> {
  if (sdk) {
    await sdk.shutdown();
    console.log('? OpenTelemetry SDK flushed and shutdown');
  }
}
