import {
  isAiProviderUrl,
  scrubMessageText,
  scrubReportedUrl,
  scrubSecretsDeep,
  scrubSecretsInString,
  scrubUrl,
} from '../sentryScrub';

describe('sentryScrub', () => {
  describe('scrubUrl', () => {
    it('redacts auth query params and token hashes', () => {
      expect(scrubUrl('https://x.test/auth/callback?access_token=abc&code=1&keep=2')).toBe(
        'https://x.test/auth/callback?access_token=%5BREDACTED%5D&code=%5BREDACTED%5D&keep=2',
      );
      expect(scrubUrl('https://x.test/#access_token=abc')).toBe('https://x.test/#[REDACTED]');
    });

    /** @critical - Kirjuri: an API key in a query string must never survive. */
    it('redacts api_key and key params', () => {
      expect(scrubUrl('https://api.openai.com/v1/x?api_key=sk-secret&key=k')).toBe(
        'https://api.openai.com/v1/x?api_key=%5BREDACTED%5D&key=%5BREDACTED%5D',
      );
    });

    it('keeps same-origin paths as paths', () => {
      expect(scrubUrl('/api/csp-report?token=abc')).toBe('/api/csp-report?token=%5BREDACTED%5D');
    });

    /**
     * Legal review P6: a PostgREST read carries the account id; no report may
     * link to the account through it.
     * @critical
     */
    it('redacts user_id filters and every UUID in path, query and hash', () => {
      const uid = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
      expect(
        scrubUrl(`https://abc.supabase.co/rest/v1/games?user_id=eq.${uid}&select=*`),
      ).toBe('https://abc.supabase.co/rest/v1/games?user_id=%5BREDACTED%5D&select=*');
      const scrubbed = scrubUrl(
        `https://abc.supabase.co/rest/v1/players/${uid}?or=(user_id.eq.${uid.toUpperCase()})#x=${uid}`,
      );
      expect(scrubbed).not.toMatch(/3f2b8c1e/i);
      expect(scrubbed).toContain('/rest/v1/players/[REDACTED]');
    });

    it('redacts ids in a relative reference too', () => {
      expect(scrubUrl('players/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b')).toBe('/players/[REDACTED]');
    });
  });

  describe('scrubReportedUrl (CSP report fields)', () => {
    /** @critical - CSP documentUri goes to Sentry from the server. */
    it('scrubs absolute and same-origin URLs', () => {
      expect(
        scrubReportedUrl('https://app.match-ops.com/?user_id=eq.3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b'),
      ).toBe('https://app.match-ops.com/?user_id=%5BREDACTED%5D');
      expect(scrubReportedUrl('/game/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b')).toBe('/game/[REDACTED]');
    });

    /** @edge-case - CSP keywords must not turn into paths. */
    it('passes CSP keywords and bare schemes through unchanged', () => {
      expect(scrubReportedUrl('inline')).toBe('inline');
      expect(scrubReportedUrl('eval')).toBe('eval');
      expect(scrubReportedUrl('data')).toBe('data');
      expect(scrubReportedUrl('blob:')).toBe('blob:');
      expect(scrubReportedUrl(undefined)).toBeUndefined();
    });

    /** @edge-case - protocol-relative values keep their form, without ids. */
    it('keeps a protocol-relative value as is, minus ids', () => {
      expect(scrubReportedUrl('//cdn.example/x/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b.js')).toBe(
        '//cdn.example/x/[REDACTED].js',
      );
    });
  });

  describe('scrubSecretsInString', () => {
    /** @critical - the shape of an OpenAI key and of a bearer header. */
    it('redacts sk- keys and bearer tokens, leaves ordinary text alone', () => {
      expect(scrubSecretsInString('failed with key sk-proj-abcdefghijklmnop123')).toBe(
        'failed with key [REDACTED]',
      );
      expect(scrubSecretsInString('Authorization: Bearer abcdefghijklmnopqrstuvwxyz')).toBe(
        'Authorization: [REDACTED]',
      );
      expect(scrubSecretsInString('skate sk-short')).toBe('skate sk-short');
    });
  });

  describe('user content (privacy 2026-11)', () => {
    /** @critical - an email address never reaches Sentry, wherever it sits. */
    it('redacts email addresses', () => {
      expect(scrubSecretsInString('sign-in failed for coach.name+x@example.fi today')).toBe(
        'sign-in failed for [REDACTED] today',
      );
      expect(scrubSecretsDeep({ a: ['x@y.com'] })).toEqual({ a: ['[REDACTED]'] });
    });

    /** @critical - quoted text in a message is where an echoed name would sit. */
    it('redacts quoted text in free-form messages, keeps the rest', () => {
      expect(scrubMessageText('A team named "FC Matti" already exists')).toBe(
        'A team named "[REDACTED]" already exists',
      );
      expect(scrubMessageText('Pelaaja „Matti” ja “Liisa” lisätty')).toBe(
        'Pelaaja "[REDACTED]" ja "[REDACTED]" lisätty',
      );
      expect(scrubMessageText('Failed to save game: timeout')).toBe('Failed to save game: timeout');
      expect(scrubMessageText('key sk-proj-abcdefghijklmnop123')).toBe('key [REDACTED]');
    });
  });

  describe('scrubSecretsDeep', () => {
    /** @critical - logger.error(extra) is the real leak vector. */
    it('scrubs nested objects and arrays, preserving structure', () => {
      const extra = {
        message: 'AI failed',
        data: { headers: { Authorization: 'Bearer abcdefghijklmnopqrstuvwxyz' }, keys: ['sk-abcdefghijklmnop'] },
        count: 3,
      };
      expect(scrubSecretsDeep(extra)).toEqual({
        message: 'AI failed',
        data: { headers: { Authorization: '[REDACTED]' }, keys: ['[REDACTED]'] },
        count: 3,
      });
    });

    /** @critical - the depth cap must fail CLOSED: nothing past it leaks. */
    it('replaces subtrees past the depth cap instead of passing them through', () => {
      let deep: Record<string, unknown> = { key: 'sk-abcdefghijklmnop' };
      for (let i = 0; i < 10; i++) deep = { child: deep };
      expect(JSON.stringify(scrubSecretsDeep(deep))).not.toContain('sk-abcdefghijklmnop');
      expect(JSON.stringify(scrubSecretsDeep(deep))).toContain('[TRUNCATED]');
    });

    it('redacts Google-style keys too', () => {
      expect(scrubSecretsDeep({ k: 'AIzaSyA1234567890abcdefghijklmnopq' })).toEqual({ k: '[REDACTED]' });
    });
  });

  it('recognises AI provider hosts by hostname, not substring', () => {
    expect(isAiProviderUrl('https://api.openai.com/v1/audio/transcriptions')).toBe(true);
    expect(isAiProviderUrl('https://x.supabase.co/rest/v1/games')).toBe(false);
    expect(isAiProviderUrl('https://api.openai.com.evil.example/v1')).toBe(false);
    expect(isAiProviderUrl('https://x.test/?redirect=api.openai.com')).toBe(false);
    expect(isAiProviderUrl('not a url')).toBe(false);
  });
});

describe('AI_PROVIDER_HOSTS stays in step with the provider table', () => {
  /**
   * @critical - a provider added to aiProvider.ts without its host here would
   * send that provider's breadcrumbs to Sentry unscrubbed.
   */
  it('lists exactly the hosts of AI_PROVIDERS', async () => {
    const { AI_PROVIDERS } = await import('@/utils/aiProvider');
    const { AI_PROVIDER_HOSTS } = await import('@/utils/sentryScrub');
    const fromTable = Object.values(AI_PROVIDERS).map((p) => new URL(p.host).hostname).sort();
    expect([...AI_PROVIDER_HOSTS].sort()).toEqual(fromTable);
  });
});
