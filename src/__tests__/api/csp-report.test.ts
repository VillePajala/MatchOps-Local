/**
 * Tests for the CSP violation report endpoint.
 * @integration
 *
 * Exercises POST directly with both browser payload shapes:
 * - Legacy `report-uri`: { "csp-report": { "effective-directive": ... } }
 * - Modern Reporting API (`report-to`): [ { type, body: { effectiveDirective, ... } } ]
 *
 * Regression (finding L3): modern reports used to throw on parse and be silently
 * dropped (never logged to Sentry).
 */

import * as Sentry from '@sentry/nextjs';

jest.mock('@sentry/nextjs', () => ({
  captureMessage: jest.fn(),
}));

// Lightweight NextResponse stand-in so we can read the status without the Next runtime.
jest.mock('next/server', () => ({
  NextResponse: class MockNextResponse {
    body: unknown;
    status: number;
    constructor(body: unknown, init?: { status?: number }) {
      this.body = body;
      this.status = init?.status ?? 200;
    }
  },
}));

// Imported after the mocks above are registered.
import { POST } from '@/app/api/csp-report/route';

type RouteResponse = { status: number };

const makeRequest = (body: string, cookies: Record<string, string> = {}) =>
  ({
    text: async () => body,
    cookies: {
      get: (name: string) =>
        cookies[name] === undefined ? undefined : { name, value: cookies[name] },
    },
  } as unknown as Request);

const captureMessage = Sentry.captureMessage as jest.Mock;

describe('CSP Report Endpoint', () => {
  const originalDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://test@sentry.example/1';
  });

  afterEach(() => {
    if (originalDsn === undefined) {
      delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    } else {
      process.env.NEXT_PUBLIC_SENTRY_DSN = originalDsn;
    }
  });

  it('logs a legacy report-uri violation to Sentry', async () => {
    const payload = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://app.example/page',
        'violated-directive': 'script-src',
        'effective-directive': 'script-src',
        'blocked-uri': 'https://evil.example/x.js',
        'source-file': 'https://app.example/page',
        'line-number': 42,
      },
    });

    const res = (await POST(makeRequest(payload) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith(
      'CSP Violation',
      expect.objectContaining({
        level: 'warning',
        tags: expect.objectContaining({ type: 'csp-violation', directive: 'script-src' }),
        extra: expect.objectContaining({
          blockedUri: 'https://evil.example/x.js',
          sourceFile: 'https://app.example/page',
          lineNumber: 42,
        }),
      }),
    );
  });

  it('logs a modern Reporting API violation to Sentry (previously dropped)', async () => {
    const payload = JSON.stringify([
      {
        type: 'csp-violation',
        age: 10,
        url: 'https://app.example/page',
        body: {
          documentURL: 'https://app.example/page',
          violatedDirective: 'img-src',
          effectiveDirective: 'img-src',
          blockedURL: 'https://evil.example/pixel.png',
          sourceFile: 'https://app.example/page',
          lineNumber: 7,
        },
      },
    ]);

    const res = (await POST(makeRequest(payload) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith(
      'CSP Violation',
      expect.objectContaining({
        tags: expect.objectContaining({ directive: 'img-src' }),
        extra: expect.objectContaining({
          documentUri: 'https://app.example/page',
          blockedUri: 'https://evil.example/pixel.png',
          lineNumber: 7,
        }),
      }),
    );
  });

  it('logs every report in a batched modern array', async () => {
    const payload = JSON.stringify([
      { type: 'csp-violation', body: { effectiveDirective: 'script-src', blockedURL: 'a' } },
      { type: 'csp-violation', body: { effectiveDirective: 'style-src', blockedURL: 'b' } },
    ]);

    const res = (await POST(makeRequest(payload) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).toHaveBeenCalledTimes(2);
  });

  it('ignores non-csp-violation entries in a modern array', async () => {
    const payload = JSON.stringify([
      { type: 'deprecation', body: { id: 'x' } },
    ]);

    const res = (await POST(makeRequest(payload) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('accepts an unrecognized shape without logging (204, no Sentry)', async () => {
    const res = (await POST(makeRequest(JSON.stringify({ foo: 'bar' })) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('returns 204 on invalid JSON', async () => {
    const res = (await POST(makeRequest('not json{') as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  /**
   * Legal review P6: the reported URLs are scrubbed before they reach Sentry.
   * @critical
   */
  it('scrubs account ids and tokens from the reported URLs', async () => {
    const uid = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    const payload = JSON.stringify([
      {
        type: 'csp-violation',
        body: {
          documentURL: `https://app.example/game/${uid}?access_token=abc`,
          effectiveDirective: 'script-src-elem',
          blockedURL: 'inline',
          sourceFile: `https://app.example/rest?user_id=eq.${uid}`,
        },
      },
    ]);

    await POST(makeRequest(payload) as never);

    expect(captureMessage).toHaveBeenCalledTimes(1);
    const extra = captureMessage.mock.calls[0][1].extra;
    expect(JSON.stringify(extra)).not.toContain(uid);
    expect(JSON.stringify(extra)).not.toContain('access_token=abc');
    expect(extra.documentUri).toBe('https://app.example/game/[REDACTED]?access_token=%5BREDACTED%5D');
    expect(extra.blockedUri).toBe('inline');
  });

  /**
   * Legal review P6: a device whose coach turned error reporting off sends the
   * off-cookie; its reports are accepted but never sent to Sentry.
   * @critical
   */
  it('drops reports from a device with error reporting off', async () => {
    const payload = JSON.stringify({
      'csp-report': { 'document-uri': 'https://app.example/page', 'effective-directive': 'img-src' },
    });

    const res = (await POST(makeRequest(payload, { matchops_diag_off: '1' }) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(204);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('rejects an oversized payload with 413', async () => {
    const huge = 'x'.repeat(10001);
    const res = (await POST(makeRequest(huge) as never)) as unknown as RouteResponse;

    expect(res.status).toBe(413);
    expect(captureMessage).not.toHaveBeenCalled();
  });
});
