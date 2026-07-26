import { performance } from 'perf_hooks';
import { randomUUID } from 'crypto';
import https from 'https';
import http from 'http';

const OTEL_EXPORTER_OTLP_ENDPOINT = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318';
const SERVICE_NAME = 'second-signature';

export enum SpanStatusCode {
  UNSET = 0,
  OK = 1,
  ERROR = 2,
}

export interface SpanAttribute {
  [key: string]: string | number | boolean;
}

export interface SpanEvent {
  name: string;
  attributes?: SpanAttribute;
  timestamp: number;
}

export class Span {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly startTime: number;
  private endTime?: number;
  private status: SpanStatusCode = SpanStatusCode.UNSET;
  private statusMessage?: string;
  private attributes: SpanAttribute = {};
  private events: SpanEvent[] = [];

  constructor(name: string, traceId: string, parentSpanId?: string) {
    this.name = name;
    this.traceId = traceId;
    this.spanId = randomUUID();
    this.parentSpanId = parentSpanId;
    this.startTime = performance.now();
  }

  setAttributes(attributes: SpanAttribute): void {
    this.attributes = { ...this.attributes, ...attributes };
  }

  setAttribute(key: string, value: string | number | boolean): void {
    this.attributes[key] = value;
  }

  addEvent(name: string, attributes?: SpanAttribute): void {
    this.events.push({
      name,
      attributes,
      timestamp: performance.now(),
    });
  }

  setStatus(code: SpanStatusCode, message?: string): void {
    this.status = code;
    this.statusMessage = message;
  }

  end(): void {
    this.endTime = performance.now();
  }

  isEnded(): boolean {
    return this.endTime !== undefined;
  }

  getDuration(): number {
    return (this.endTime || performance.now()) - this.startTime;
  }

  toJSON() {
    const end = this.endTime || performance.now();
    return {
      traceId: this.traceId,
      spanId: this.spanId,
      parentSpanId: this.parentSpanId,
      name: this.name,
      startTime: this.startTime,
      endTime: end,
      duration: this.getDuration(),
      status: this.status,
      statusMessage: this.statusMessage,
      attributes: this.attributes,
      events: this.events,
    };
  }
}

export class Tracer {
  private spans: Map<string, Span> = new Map();
  private currentSpanStack: Span[] = [];
  private traceId: string;

  constructor() {
    this.traceId = randomUUID();
  }

  startSpan(name: string, options?: { parent?: Span }): Span {
    const parentSpanId = options?.parent?.spanId;
    const span = new Span(name, this.traceId, parentSpanId);
    this.spans.set(span.spanId, span);
    this.currentSpanStack.push(span);
    return span;
  }

  getCurrentSpan(): Span | undefined {
    return this.currentSpanStack[this.currentSpanStack.length - 1];
  }

  endSpan(span: Span): void {
    span.end();
    if (this.currentSpanStack[this.currentSpanStack.length - 1] === span) {
      this.currentSpanStack.pop();
    }
  }

  getTraceId(): string {
    return this.traceId;
  }

  getSpans(): Span[] {
    return Array.from(this.spans.values());
  }

  async export(): Promise<void> {
    const spans = this.getSpans();
    const traceData = {
      resourceSpans: [
        {
          resource: {
            attributes: {
              'service.name': SERVICE_NAME,
              'service.version': '1.0.0',
            },
          },
          scopeSpans: [
            {
              scope: {
                name: SERVICE_NAME,
                version: '1.0.0',
              },
              spans: spans.map((span) => {
                const spanJson = span.toJSON();
                return {
                  traceId: span.traceId,
                  spanId: span.spanId,
                  parentSpanId: span.parentSpanId,
                  name: span.name,
                  startTimeUnixNano: span.startTime * 1000000,
                  endTimeUnixNano: (spanJson.endTime || performance.now()) * 1000000,
                  attributes: Object.entries(spanJson.attributes).map(([key, value]) => ({
                    key,
                    value: {
                      stringValue: String(value),
                    },
                  })),
                  status: {
                    code: spanJson.status,
                    message: spanJson.statusMessage || '',
                  },
                };
              }),
            },
          ],
        },
      ],
    };

    await this.sendToOTLP(traceData);
  }

  private async sendToOTLP(traceData: any): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = new URL(`${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces`);
      const isHttps = url.protocol === 'https:';
      const client = isHttps ? https : http;

      const payload = JSON.stringify(traceData);
      const options = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      };

      const req = client.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode === 200 || res.statusCode === 202) {
            resolve();
          } else {
            reject(new Error(`OTLP export failed with status ${res.statusCode}: ${data}`));
          }
        });
      });

      req.on('error', reject);
      req.write(payload);
      req.end();
    });
  }
}

export class Context {
  private values: Map<string, any> = new Map();

  setValue(key: string, value: any): Context {
    const newContext = new Context();
    newContext.values = new Map(this.values);
    newContext.values.set(key, value);
    return newContext;
  }

  getValue(key: string): any {
    return this.values.get(key);
  }

  async with<T>(callback: () => Promise<T> | T): Promise<T> {
    return callback();
  }
}

// Global instances
let currentTracer: Tracer | undefined;
const contextStack: Context[] = [new Context()];

export function initializeOTel() {
  currentTracer = new Tracer();
  console.log(`OpenTelemetry initialized (endpoint: ${OTEL_EXPORTER_OTLP_ENDPOINT})`);
}

export function getTracer(): Tracer {
  if (!currentTracer) {
    currentTracer = new Tracer();
  }
  return currentTracer;
}

export const tracer = {
  startSpan: (name: string, options?: { parent?: Span }): Span => {
    return getTracer().startSpan(name, options);
  },
};

export const context = {
  active: () => contextStack[contextStack.length - 1] || new Context(),
  with: <T,>(ctx: Context, callback: () => Promise<T> | T): Promise<T> | T => {
    contextStack.push(ctx);
    try {
      return callback();
    } finally {
      contextStack.pop();
    }
  },
};

export async function exportTraces(): Promise<void> {
  if (currentTracer) {
    await currentTracer.export();
  }
}
