/**
 * Kirjuri AI settings card.
 * @critical - the gate precedes the key, the key is stored only after the
 * provider accepts it, and disconnect removes it from the device.
 */
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import AiSettingsCard from '../AiSettingsCard';
import { deleteAllClips } from '@/utils/audioClipStore';
import {
  acceptAiConsent,
  getAiProviderState,
  primeAccountModelIdsForTests,
  resetAiProviderStateForTests,
  setAiModel,
  setAiProviderKey,
} from '@/utils/aiProvider';
import { recordAiUsage, resetAiUsageStateForTests } from '@/utils/aiUsage';
import { setLabsEnabled } from '@/utils/labs';
import { DRAFTING_MODEL, DRILL_SKETCH_MODEL } from '@/utils/aiDrafting';

const showToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast }) }));
jest.mock('@/utils/audioClipStore', () => ({ deleteAllClips: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string, options?: Record<string, unknown>) =>
      (fallback ?? _key).replace(/\{\{(\w+)\}\}/g, (_m, name) => String(options?.[name] ?? '')),
  }),
}));

const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  resetAiProviderStateForTests();
  setLabsEnabled(true); // the AI is reachable only with the labs switch on
  resetAiUsageStateForTests();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('AiSettingsCard', () => {
  it('says it is experimental and links the page for families', () => {
    render(<AiSettingsCard userId="u1" />);
    expect(screen.getByTestId('ai-experimental')).toHaveTextContent('Experimental');
    expect(screen.getByTestId('ai-parent-page')).toHaveAttribute('href', '/voice-notes');
    // Treenit #35: drill sketches take the same own-provider path, and the help text says so.
    expect(screen.getByTestId('ai-drill-sketch-note')).toHaveTextContent('your own provider');
  });

  it('starts with Set up only - no key field before consent', () => {
    render(<AiSettingsCard userId="u1" />);
    expect(screen.getByTestId('ai-status')).toHaveTextContent('Not connected');
    expect(screen.getByTestId('ai-setup')).toBeInTheDocument();
    expect(screen.queryByLabelText(/API key/)).not.toBeInTheDocument();
  });

  it('gate -> key -> provider check -> connected; disconnect removes the key', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    render(<AiSettingsCard userId="u1" />);
    fireEvent.click(screen.getByTestId('ai-setup'));
    fireEvent.click(screen.getByTestId('ai-consent-box-1'));
    fireEvent.click(screen.getByTestId('ai-consent-box-2'));
    fireEvent.click(screen.getByTestId('ai-consent-box-3'));
    fireEvent.click(screen.getByTestId('ai-consent-accept'));

    const input = screen.getByLabelText(/API key/);
    fireEvent.change(input, { target: { value: 'sk-proj-abcdefghijklmnop9876' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-connect'));
    });
    await waitFor(() => expect(screen.getByTestId('ai-status')).toHaveTextContent('Connected'));
    expect(screen.getByTestId('ai-connected-line')).toHaveTextContent('••••9876');
    expect(getAiProviderState().connected).toBe(true);
    expect(showToast).toHaveBeenCalledWith('AI provider connected.', 'success');

    fireEvent.click(screen.getByTestId('ai-disconnect'));
    expect(localStorage.getItem('matchops_ai_key')).toBeNull();
    expect(screen.getByTestId('ai-status')).toHaveTextContent('Not connected');
  });

  /** @critical - a rejected key is never stored. */
  it('does not store a key the provider rejects', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 });
    acceptAiConsent();
    render(<AiSettingsCard userId="u1" />);
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: 'sk-bad-abcdefghijklmnop' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-connect'));
    });
    expect(localStorage.getItem('matchops_ai_key')).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/rejected/), 'error');
  });

  it('pseudonymization toggle persists', () => {
    acceptAiConsent();
    setAiProviderKey('sk-abcdefghijklmnop');
    render(<AiSettingsCard userId="u1" />);
    const box = screen.getByTestId('ai-pseudonymize') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(getAiProviderState().pseudonymize).toBe(false);
  });

  /** The pickers list the account's cheap tiers - the GPT-6 era's terra / luna too - never a flagship. */
  it('model pickers: default named as resolved, new cheap families offered, flagships not', async () => {
    primeAccountModelIdsForTests(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.4-mini', 'gpt-5-mini-2025-08-07', 'gpt-4.1-mini']);
    acceptAiConsent();
    setAiProviderKey('sk-abcdefghijklmnop');
    render(<AiSettingsCard userId="u1" />);
    const drafting = screen.getByTestId('ai-model-select') as HTMLSelectElement;
    await waitFor(() => expect([...drafting.options].map((o) => o.value)).toContain('gpt-6-luna'));
    const values = [...drafting.options].map((o) => o.value);
    expect(values).toEqual(expect.arrayContaining(['', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.4-mini', 'gpt-4.1-mini']));
    expect(values).not.toEqual(expect.arrayContaining(['gpt-6.2-sol']));
    expect(values).not.toEqual(expect.arrayContaining(['gpt-6.2-astra']));
    expect(values).not.toContain('gpt-5-mini-2025-08-07');
    expect(drafting.options[0].textContent).toBe('gpt-6.1-terra (default)');
    expect(screen.getByTestId('ai-sketch-model-select')).toHaveValue('');
  });

  /** The sketch has its own model, next to the drafting one; the choice persists and never moves the drafting model. */
  it('sketch model select: the choice persists, drafting model untouched', async () => {
    primeAccountModelIdsForTests([DRILL_SKETCH_MODEL, 'gpt-6-luna']);
    acceptAiConsent();
    setAiProviderKey('sk-abcdefghijklmnop');
    const { unmount } = render(<AiSettingsCard userId="u1" />);
    const select = screen.getByTestId('ai-sketch-model-select') as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.value)).toContain('gpt-6-luna'));
    expect(select.value).toBe('');
    expect(select.options[0].textContent).toBe(`${DRILL_SKETCH_MODEL} (default)`);
    act(() => {
      fireEvent.change(select, { target: { value: 'gpt-6-luna' } });
    });
    expect(getAiProviderState().sketchModel).toBe('gpt-6-luna');
    expect(getAiProviderState().model).toBeNull();
    unmount();

    // Shown again from storage: the select names the model that will be used.
    render(<AiSettingsCard userId="u1" />);
    expect(screen.getByTestId('ai-sketch-model-select')).toHaveValue('gpt-6-luna');
    act(() => {
      fireEvent.change(screen.getByTestId('ai-sketch-model-select'), { target: { value: '' } });
    });
    expect(getAiProviderState().sketchModel).toBeNull();
  });

  /** @critical a retired saved choice is named with the model used instead - never swapped silently. */
  it('a saved model that is gone from the account is named, with what is used instead', async () => {
    primeAccountModelIdsForTests(['gpt-5.4-mini', 'gpt-6-luna']);
    acceptAiConsent();
    setAiProviderKey('sk-abcdefghijklmnop');
    setAiModel('gpt-5-mini');
    render(<AiSettingsCard userId="u1" />);
    const note = await screen.findByTestId('ai-model-select-replaced');
    expect(note).toHaveTextContent('gpt-5-mini is no longer on your account, so gpt-5.4-mini is used instead.');
    expect(screen.getByTestId('ai-model-select')).toHaveValue('');
    expect((screen.getByTestId('ai-model-select') as HTMLSelectElement).options[0].textContent).toBe('gpt-5.4-mini (default)');
    // The saved choice is kept (it may come back), only not used.
    expect(getAiProviderState().model).toBe('gpt-5-mini');
    expect(DRAFTING_MODEL).toBe('gpt-6.1-terra');
  });

  /** The number a coach checks to answer "is this costing me anything?". */
  it('shows nothing used until a request happens, then the running estimate', () => {
    const { rerender } = render(<AiSettingsCard userId="u1" />);
    expect(screen.getByTestId('ai-usage')).toHaveTextContent('Nothing used on this device yet.');

    act(() => {
      recordAiUsage('drafting', 0.0021);
      recordAiUsage('transcription', 0.003);
    });
    rerender(<AiSettingsCard userId="u1" />);

    const usage = screen.getByTestId('ai-usage');
    expect(usage).toHaveTextContent('~$0.01');
    expect(usage).toHaveTextContent('1 transcriptions, 1 report drafts');
    expect(screen.queryByTestId('ai-usage-sketches')).not.toBeInTheDocument();
    act(() => {
      recordAiUsage('sketch', 0.01);
    });
    rerender(<AiSettingsCard userId="u1" />);
    expect(screen.getByTestId('ai-usage-sketches')).toHaveTextContent('Drill sketches: 1');
    // Never presented as the real bill.
    expect(usage).toHaveTextContent(/estimate/i);

    act(() => {
      fireEvent.click(screen.getByTestId('ai-usage-reset'));
    });
    expect(screen.getByTestId('ai-usage')).toHaveTextContent('Nothing used on this device yet.');
  });

  it('delete all recordings asks first, then clears the device store', async () => {
    render(<AiSettingsCard userId="u1" />);
    fireEvent.click(screen.getByTestId('ai-delete-recordings'));
    expect(deleteAllClips).not.toHaveBeenCalled();
    expect(screen.getByText('Delete all recordings?')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]);
    });
    expect(deleteAllClips).toHaveBeenCalledWith('u1');
  });
});
