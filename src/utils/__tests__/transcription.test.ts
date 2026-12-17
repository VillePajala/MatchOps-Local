/**
 * Kirjuri transcription engine (BYOK OpenAI).
 * @critical - audio goes only to the coach's own provider with the key in the
 * Authorization header, the roster is passed as a vocabulary hint, and every
 * failure has a typed kind the inbox can explain.
 */
import {
  dictationVocabularyFor,
  TranscriptionError,
  TRANSCRIPTION_TIMEOUT_MESSAGE,
  buildVocabularyPrompt,
  estimateTranscriptionUsd,
  getTranscriptionEngine,
  isPromptEcho,
} from '../transcription';
import { acceptAiConsent, listAiModels, resetAiProviderStateForTests, setAiProviderKey } from '@/utils/aiProvider';
import { setLabsEnabled } from '@/utils/labs';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const fetchMock = jest.fn();

beforeEach(() => {
  localStorage.clear();
  resetAiProviderStateForTests();
  setLabsEnabled(true); // the AI is reachable only with the labs switch on
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const connect = () => {
  acceptAiConsent();
  setAiProviderKey('sk-proj-abcdefghijklmnop');
};

describe('getTranscriptionEngine', () => {
  it('is null until consent + key exist', () => {
    expect(getTranscriptionEngine()).toBeNull();
    connect();
    expect(getTranscriptionEngine()?.id).toBe('byok-openai');
  });
});

describe('byok-openai engine', () => {
  it('posts the clip as multipart with model, language and the roster prompt; key only in the header', async () => {
    connect();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ text: '  Emman syöttö  ' }) });
    const clip = new Blob(['abc'], { type: 'audio/webm;codecs=opus' });

    const text = await getTranscriptionEngine()!.transcribe(clip, { language: 'fi', vocabulary: ['Emma', 'Matti', 'Emma'] });

    expect(text).toBe('Emman syöttö');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(url).not.toContain('sk-');
    expect(init.headers.Authorization).toBe('Bearer sk-proj-abcdefghijklmnop');
    const form = init.body as FormData;
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe');
    expect(form.get('language')).toBe('fi');
    expect(form.get('prompt')).toBe('Pelaajat: Emma, Matti.');
    const file = form.get('file') as File;
    expect(file.name).toBe('clip.webm');
  });

  it('puts an optional prompt hint in front of the roster prompt; without one the prompt is unchanged', async () => {
    connect();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ text: 'rondo' }) });
    const engine = getTranscriptionEngine()!;
    const clip = new Blob(['abc'], { type: 'audio/webm' });

    await engine.transcribe(clip, { language: 'fi', vocabulary: [], prompt: 'Jalkapalloharjoite: rondo, kartio.' });
    expect((fetchMock.mock.calls[0][1].body as FormData).get('prompt')).toBe('Jalkapalloharjoite: rondo, kartio.');

    await engine.transcribe(clip, { language: 'fi', vocabulary: ['Emma'], prompt: 'Hint.' });
    expect((fetchMock.mock.calls[1][1].body as FormData).get('prompt')).toBe('Hint. Pelaajat: Emma.');

    await engine.transcribe(clip, { language: 'fi', vocabulary: [] });
    expect((fetchMock.mock.calls[2][1].body as FormData).get('prompt')).toBeNull();
  });

  it('a request that ran out of time is a network failure marked as a timeout', async () => {
    connect();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(
      getTranscriptionEngine()!.transcribe(new Blob(['x']), { language: 'fi', vocabulary: [] }),
    ).rejects.toMatchObject({ kind: 'network', message: TRANSCRIPTION_TIMEOUT_MESSAGE });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(
      getTranscriptionEngine()!.transcribe(new Blob(['x']), { language: 'fi', vocabulary: [] }),
    ).rejects.toMatchObject({ kind: 'network', message: 'network' });
  });

  it('maps provider failures to typed errors', async () => {
    connect();
    const engine = getTranscriptionEngine()!;
    const clip = new Blob(['abc'], { type: 'audio/webm' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(engine.transcribe(clip, { language: 'fi', vocabulary: [] })).rejects.toMatchObject({ kind: 'unauthorized' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429 });
    await expect(engine.transcribe(clip, { language: 'fi', vocabulary: [] })).rejects.toMatchObject({ kind: 'rateLimited' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400 });
    await expect(engine.transcribe(clip, { language: 'fi', vocabulary: [] })).rejects.toMatchObject({ kind: 'rejected' });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(engine.transcribe(clip, { language: 'fi', vocabulary: [] })).rejects.toBeInstanceOf(TranscriptionError);
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ nope: 1 }) });
    await expect(engine.transcribe(clip, { language: 'fi', vocabulary: [] })).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('refuses without a key even if consent exists', async () => {
    acceptAiConsent();
    // Engine resolved while connected, then the key vanishes (disconnect in another tab).
    setAiProviderKey('sk-abcdefghijklmnop');
    const engine = getTranscriptionEngine()!;
    localStorage.removeItem('matchops_ai_key');
    await expect(engine.transcribe(new Blob(['x']), { language: 'fi', vocabulary: [] })).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('listAiModels', () => {
  const account = [
    'gpt-5', 'gpt-5-chat-latest', 'gpt-5-mini', 'gpt-5-mini-2025-08-07', 'gpt-5-nano',
    'gpt-5-pro', 'gpt-5-codex', 'gpt-5-search-api', 'gpt-5.1-codex-mini',
    'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5.4-pro', 'gpt-5.5-pro', 'gpt-5.6-sol',
    'text-embedding-3-small', 'gpt-4o-mini-transcribe',
  ];

  /** @critical - a mis-tap in a settings list must not be able to run up a bill. */
  it('offers only the cheap tiers from the account, never a flagship or a pro model', async () => {
    connect();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: account.map((id) => ({ id })) }) });

    const models = await listAiModels();

    expect(models).toEqual(['gpt-5-mini', 'gpt-5-nano', 'gpt-5.4-mini', 'gpt-5.4-nano']);
    for (const expensive of ['gpt-5', 'gpt-5-pro', 'gpt-5.4', 'gpt-5.5-pro', 'gpt-5.6-sol', 'gpt-5-chat-latest']) {
      expect(models).not.toContain(expensive);
    }
    // Nor the wrong kind of model, nor a date-stamped duplicate of an alias.
    expect(models).not.toContain('gpt-5.1-codex-mini');
    expect(models).not.toContain('gpt-5-mini-2025-08-07');
    expect(models).not.toContain('gpt-4o-mini-transcribe');
  });

  it('reads from the account rather than a guess, on the free endpoint', async () => {
    connect();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [] }) });

    await listAiModels();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/models');
    expect(init.headers.Authorization).toBe('Bearer sk-proj-abcdefghijklmnop');
  });

  it('offers nothing rather than failing when it cannot ask', async () => {
    expect(await listAiModels()).toEqual([]);
    connect();
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    expect(await listAiModels()).toEqual([]);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await listAiModels()).toEqual([]);
  });
});

describe('helpers', () => {
  it('builds a short, de-duplicated vocabulary prompt', () => {
    expect(buildVocabularyPrompt([])).toBe('');
    expect(buildVocabularyPrompt([' Emma ', 'Emma', 'Sofi'])).toBe('Pelaajat: Emma, Sofi.');
    expect(buildVocabularyPrompt(Array.from({ length: 60 }, (_, i) => `P${i}`)).split(', ')).toHaveLength(40);
  });

  it('estimates cost rounded up to a cent', () => {
    expect(estimateTranscriptionUsd(0)).toBe(0);
    expect(estimateTranscriptionUsd(30_000)).toBe(0.01); // half a minute
    expect(estimateTranscriptionUsd(10 * 60_000)).toBe(0.03);
  });
});

describe('dictationVocabularyFor', () => {
  const P = (name: string, nickname?: string) => ({ name, nickname });

  it('sends first names and nicknames, in the coach spelling', () => {
    expect(dictationVocabularyFor([P('Emma Virtanen', 'Emma'), P('Matti Korhonen')]))
      .toEqual(['Emma', 'Matti']);
  });

  it('dedupes case-insensitively but keeps the original casing', () => {
    expect(dictationVocabularyFor([P('Emma Virtanen', 'emma'), P('Emma Korhonen')])).toEqual(['emma']);
  });

  it('skips a one-letter term, which is an initial rather than a name', () => {
    expect(dictationVocabularyFor([P('A Virtanen')])).toEqual([]);
  });

  /**
   * @critical - this list is text about children that leaves the device on
   * every clip. The caller decides the scope; this only proves the function
   * adds nobody the caller did not pass in.
   */
  it('sends nobody the caller did not pass in', () => {
    expect(dictationVocabularyFor([])).toEqual([]);
    expect(dictationVocabularyFor([P('Emma Virtanen')])).toEqual(['Emma']);
  });
});

/**
 * The model can hand the hint back as the transcript of a quiet take
 * (owner report 2026-12-10). Such a reply must never reach the coach's text.
 * @edge-case
 */
describe('prompt echo guard', () => {
  const drillHint =
    'Valmentaja kuvailee jalkapalloharjoitetta. Siinä voi olla rondoja, kartioita, tötsiä, seinäsyöttöjä ja prässiä.';
  const oldListHint = 'Jalkapalloharjoite: rondo, kartio, tötsä, jalkapohja, laituri, keskitys, seinäsyöttö, pujottelu.';

  it('flags the whole hint, a truncated copy and the owner-reported list echo', () => {
    expect(isPromptEcho(drillHint, drillHint)).toBe(true);
    expect(isPromptEcho('Valmentaja kuvailee jalkapalloharjoitetta.', drillHint)).toBe(true);
    expect(isPromptEcho('Siinä voi olla rondoja, kartioita, tötsiä, seinäsyöttöjä', drillHint)).toBe(true);
    expect(
      isPromptEcho(
        'Jalkapalloharjoite: rondo, kartio, tötsä, jalkapohja, laituri, keskitys, seinäsyöttö, pujottelu, pienpeli…',
        oldListHint,
      ),
    ).toBe(true);
    expect(isPromptEcho('Pelaajat: Emma, Aino, Leo.', 'Pelaajat: Emma, Aino, Leo.')).toBe(true);
  });

  it('keeps real speech, including notes that use the hinted words or name hinted players', () => {
    expect(isPromptEcho('Rondo neljä vastaan kaksi, kaksi kosketusta ja prässi heti menetyksestä.', drillHint)).toBe(false);
    expect(isPromptEcho('rondoja ja kartioita', drillHint)).toBe(false);
    expect(isPromptEcho('Emma teki maalin', 'Pelaajat: Emma, Aino, Leo, Matti, Onni.')).toBe(false);
    expect(isPromptEcho('Emma, Aino, Leo', 'Pelaajat: Emma, Aino, Leo.')).toBe(false);
    expect(isPromptEcho('Emma', 'Pelaajat: Emma.')).toBe(false);
    expect(isPromptEcho('', drillHint)).toBe(false);
    expect(isPromptEcho('rondo', '')).toBe(false);
  });

  it('the engine returns nothing for an echo (drill hint and match roster hint), real words unchanged', async () => {
    connect();
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ text: drillHint }) });
    const clip = new Blob(['abc'], { type: 'audio/webm' });
    const engine = getTranscriptionEngine()!;
    expect(await engine.transcribe(clip, { language: 'fi', vocabulary: [], prompt: drillHint })).toBe('');

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ text: 'Pelaajat: Emma, Matti.' }) });
    expect(await engine.transcribe(clip, { language: 'fi', vocabulary: ['Emma', 'Matti'] })).toBe('');

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ text: 'Emma ja Matti' }) });
    expect(await engine.transcribe(clip, { language: 'fi', vocabulary: ['Emma', 'Matti'] })).toBe('Emma ja Matti');
  });
});
