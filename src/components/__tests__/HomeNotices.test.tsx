/**
 * Home's notices: one place under the header, one card at a time, in order.
 *
 * @module components/__tests__/HomeNotices
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import HomeNotices from '../HomeNotices';
import { NOTICE_ORDER, NOTICE_TAP_GUARD_MS, useNoticeTurn } from '../noticeStore';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'user-1' }) }));
jest.mock('@/utils/fullBackup', () => ({ exportFullBackup: jest.fn() }));
jest.mock('@/utils/appSettings', () => ({
  getLastOffDeviceBackupTime: jest.fn().mockResolvedValue(null),
  getBackupReminderDismissedTime: jest.fn().mockResolvedValue(null),
  setBackupReminderDismissed: jest.fn().mockResolvedValue(true),
  getDataFirstSeenTime: jest.fn().mockResolvedValue(1),
  markDataFirstSeen: jest.fn().mockResolvedValue(undefined),
}));
let mockSamsung = true;
jest.mock('@/utils/samsungDarkNotice', () => ({
  readSamsungDarkNoticeEnv: () => ({}),
  shouldShowSamsungDarkNotice: () => mockSamsung,
  dismissSamsungDarkNotice: jest.fn(),
  buildOpenInChromeUrl: () => null,
}));

const UpdateCard = ({ due }: { due: boolean }) =>
  useNoticeTurn('update', due) ? <div data-testid="update-card" /> : null;

const props: React.ComponentProps<typeof HomeNotices> = {
  offline: false,
  cloudCheck: null,
  onMoveToCloud: jest.fn(),
  hasSavedGames: true,
};
const show = async (over: Partial<typeof props> = {}, update = false) => {
  const ui = (u: boolean) => (
    <>
      <UpdateCard due={u} />
      <HomeNotices {...props} {...over} />
    </>
  );
  const view = render(ui(update));
  await act(async () => {}); // The backup reminder reads its timestamps.
  return { ...view, setUpdate: (u: boolean) => view.rerender(ui(u)) };
};
const invitation = () => screen.queryByTestId('cloud-invitation');
const samsung = () => screen.queryByTestId('samsung-dark-notice');
const backup = () => screen.queryByRole('button', { name: 'Back up now' });

describe('HomeNotices', () => {
  let now = 1_800_000_000_000;
  beforeEach(() => {
    localStorage.clear();
    mockSamsung = true;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    now += 60_000;
    jest.restoreAllMocks();
  });

  it('keeps the agreed order', () => {
    expect(NOTICE_ORDER).toEqual(['update', 'invitation', 'samsung', 'backup']);
  });

  /** None is lost: each waits and comes up when the one before is answered. @critical */
  it('shows one card at a time; the next comes as the one before is closed', async () => {
    await show();
    expect(invitation()).toBeInTheDocument();
    expect(samsung()).toBeNull();
    expect(backup()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(invitation()).toBeNull();
    expect(samsung()).toBeInTheDocument();
    expect(backup()).toBeNull();

    now += NOTICE_TAP_GUARD_MS;
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(samsung()).toBeNull();
    expect(backup()).toBeInTheDocument();
  });

  it('the update card goes first, and the waiting card returns after it', async () => {
    const { setUpdate } = await show({}, true);
    expect(screen.getByTestId('update-card')).toBeInTheDocument();
    expect(invitation()).toBeNull();
    setUpdate(false);
    expect(invitation()).toBeInTheDocument();
  });

  /** @edge-case */
  it('a double tap does not answer the card that took the first one\'s place', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(samsung()).toBeInTheDocument();
  });

  it('the offline line and the cloud check stay above the card', async () => {
    const onRetry = jest.fn();
    mockSamsung = false;
    await show({ offline: true, cloudCheck: { failed: true, onRetry }, onMoveToCloud: undefined });
    const lines = screen.getAllByRole('status');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(screen.getByTestId('offline-grace-banner'));
    expect(lines[1]).toBe(screen.getByTestId('cloud-data-pending'));
    expect(lines[2]).toContainElement(backup());
    fireEvent.click(screen.getByTestId('cloud-data-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('while still loading the cloud check has no button, and the Samsung card waits', async () => {
    await show({ cloudCheck: { failed: false, onRetry: jest.fn() }, onMoveToCloud: undefined, hasSavedGames: false });
    expect(screen.getByTestId('cloud-data-pending')).toHaveTextContent('Loading your data...');
    expect(screen.queryByTestId('cloud-data-retry')).toBeNull();
    expect(samsung()).toBeNull();
  });
});
