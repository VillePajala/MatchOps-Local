import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { dialogActionsStyle } from '@/styles/modalStyles';
import TrainingResourcesModal from './TrainingResourcesModal';

const mockReset = jest.fn();
const mockPlan = { id: 'user_warmup_plan', sections: [{ id: 's1', title: '1. 10 min / Warm-up', content: 'Run' }] };

jest.mock('@/hooks/useWarmupPlan', () => ({
  useWarmupPlan: () => ({
    plan: mockPlan, isLoading: false, error: null, savePlan: jest.fn(), resetToDefault: mockReset, isSaving: false, isResetting: false,
  }),
}));

// jsdom has no structuredClone; the plan is plain JSON.
const originalStructuredClone = global.structuredClone;
beforeAll(() => {
  global.structuredClone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
});
afterAll(() => {
  global.structuredClone = originalStructuredClone;
});

/**
 * The reset question: a wrong tap loses the coach's own warm-up plan.
 * @critical
 */
describe('TrainingResourcesModal reset question', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockReset.mockResolvedValue(mockPlan);
    await act(async () => { await i18n.changeLanguage('en'); });
  });

  const openQuestion = () => {
    render(<TrainingResourcesModal isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('warmupPlanModal.editButton') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('warmupPlanModal.resetToDefaultButton') }));
    const row = screen.getByRole('heading', { name: i18n.t('warmupPlanModal.resetConfirmTitle') })
      .parentElement?.lastElementChild as HTMLElement;
    return { row, cancel: row.children[0], reset: row.children[1] };
  };

  it('has cancel before reset on the shared row; cancel closes it and resets nothing', () => {
    const { row, cancel, reset } = openQuestion();
    expect(row.className).toBe(dialogActionsStyle);
    expect(cancel).toHaveTextContent(i18n.t('common.cancelButton'));
    expect(reset).toHaveTextContent(i18n.t('warmupPlanModal.resetButton'));

    fireEvent.click(cancel);
    expect(row).not.toBeInTheDocument();
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('resets on the red button', async () => {
    const { reset } = openQuestion();
    fireEvent.click(reset);
    await waitFor(() => expect(mockReset).toHaveBeenCalledTimes(1));
  });
});
