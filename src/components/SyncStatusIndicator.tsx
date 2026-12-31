'use client';

/**
 * Sync Status Indicator Component
 *
 * Shows the current sync status on the field and in Settings (Account).
 * - Local mode: Phone icon only (no text)
 * - Cloud mode: Cloud icon, in Settings with a tick or a count beside it
 * - Cloud mode without subscription: Paused icon (sync disabled)
 *
 * @see docs/03-active-plans/local-first-sync-plan.md
 */

import React from 'react';
import {
  HiOutlineCloud,
  HiOutlineDevicePhoneMobile,
  HiOutlineExclamationCircle,
  HiOutlineArrowPath,
  HiOutlineSignalSlash,
  HiOutlinePause,
  HiCheck,
} from 'react-icons/hi2';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { useSubscriptionOptional } from '@/contexts/SubscriptionContext';
import { useTranslation } from 'react-i18next';
import { useModalContext } from '@/contexts/ModalProvider';
import { iconButtonBaseStyle } from '@/styles/modalStyles';

interface SyncStatusIndicatorProps {
  /** Optional click handler for opening sync details */
  onClick?: () => void;
  /** 'standalone' (round house button, in Settings) or 'field' (matches the field's tools) */
  variant?: 'standalone' | 'field';
}

/**
 * Compact sync status indicator for the field overlay or Settings
 */
export const SyncStatusIndicator: React.FC<SyncStatusIndicatorProps> = ({ onClick, variant = 'standalone' }) => {
  const isField = variant === 'field';
  // Field variant: a 40px round button (44px touch target via the ::before
  // pad in fieldBaseClass) matching the other field tools - in px like them, so
  // the row keeps its size with large text
  const containerClass = 'w-[40px] h-[40px]';
  const iconClass = isField ? 'w-[20px] h-[20px]' : 'w-5 h-5';
  // Colour says how the sync is doing; the standalone button uses the house tones.
  const warnTone = isField ? 'text-amber-400' : 'text-action';
  const failTone = isField ? 'text-red-400' : 'text-loss';
  const { t } = useTranslation();
  const { mode, state, pendingCount, failedCount, isPaused, hasAuthFailure, hasServerFailure, isLoading: syncLoading } = useSyncStatus();
  const subscription = useSubscriptionOptional();
  const { openSettingsToTab } = useModalContext();

  // Default click handler opens Settings modal to Account tab
  const handleClick = onClick ?? (() => openSettingsToTab('account'));

  // Check subscription status for cloud mode
  const subscriptionLoading = !subscription || subscription.isLoading;
  const hasSubscription = subscription?.isActive ?? false;

  // Field variant base styles: the frosted navy disc the field tools use
  // (matchFieldToolStyle), so the sync status sits with them over the grass
  const fieldBaseClass = "relative rounded-full bg-[rgb(15_23_42/0.7)] hover:bg-[rgb(15_23_42/0.82)] backdrop-blur-[12px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1),0_6px_12px_-8px_rgb(2_6_23/0.7)] before:absolute before:-inset-0.5 before:rounded-full before:content-[''] focus:outline-none focus-visible:ring-2 focus-visible:ring-action";
  // Nothing needs the coach (stored locally, synced, syncing, offline): a
  // quiet grey mark on a fainter disc. Colour (amber/red) is kept for the
  // states that DO need attention - pending, paused, failed.
  const fieldQuietClass = "relative rounded-full bg-[rgb(15_23_42/0.42)] hover:bg-[rgb(15_23_42/0.6)] backdrop-blur-[8px] before:absolute before:-inset-0.5 before:rounded-full before:content-[''] focus:outline-none focus-visible:ring-2 focus-visible:ring-action";
  // The house round button; it widens into a pill when a tick or a count sits
  // beside the icon.
  const standaloneClass = `${iconButtonBaseStyle} s1-ghost gap-1.5 px-3 cursor-pointer`;
  const quietIconClass = 'w-[18px] h-[18px] text-ink-3';

  // Local mode: just phone icon
  if (mode === 'local') {
    const localContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldQuietClass} transition-colors cursor-pointer`
      : standaloneClass;

    return (
      <button
        type="button"
        onClick={handleClick}
        className={localContainerClass}
        title={t('syncStatus.localTitle', 'Data stored locally on device')}
        aria-label={t('syncStatus.localTitle', 'Data stored locally on device')}
      >
        <HiOutlineDevicePhoneMobile className={isField ? quietIconClass : `${iconClass} text-ink-2`} />
      </button>
    );
  }

  // Cloud mode: show loading state while sync status is initializing
  // This prevents showing misleading 'synced' (green) when actual status is unknown
  if (syncLoading) {
    const loadingContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldQuietClass} transition-colors cursor-pointer`
      : standaloneClass;

    return (
      <button
        type="button"
        onClick={handleClick}
        className={loadingContainerClass}
        title={t('syncStatus.loadingTitle', 'Checking sync status...')}
        aria-label={t('syncStatus.loadingTitle', 'Checking sync status...')}
      >
        <HiOutlineArrowPath className={isField ? `${quietIconClass} animate-spin` : `${iconClass} text-ink-2 animate-spin`} />
      </button>
    );
  }

  // Cloud mode without subscription: show paused state (subscription required)
  // Don't show confusing pending/error counts when sync is effectively disabled
  if (!subscriptionLoading && !hasSubscription) {
    const pausedContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldBaseClass} transition-colors cursor-pointer`
      : standaloneClass;

    return (
      <button
        type="button"
        onClick={handleClick}
        className={pausedContainerClass}
        title={t('syncStatus.pausedTitle', 'Sync paused - subscription required')}
        aria-label={t('syncStatus.pausedTitle', 'Sync paused - subscription required')}
      >
        <HiOutlinePause className={`${iconClass} ${warnTone}`} />
      </button>
    );
  }

  // Cloud mode with user-initiated pause: show paused state with pending count
  if (isPaused) {
    const pausedContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldBaseClass} transition-colors cursor-pointer`
      : standaloneClass;

    const pauseTitle = pendingCount > 0
      ? t('syncStatus.pausedWithPending', 'Sync paused - {{count}} changes waiting', { count: pendingCount })
      : t('syncStatus.pausedByUser', 'Sync paused');

    return (
      <button
        type="button"
        onClick={handleClick}
        className={pausedContainerClass}
        title={pauseTitle}
        aria-label={pauseTitle}
      >
        <HiOutlinePause className={`${iconClass} ${warnTone}`} />
        {/* Show pending count badge if there are pending operations */}
        {!isField && pendingCount > 0 && (
          <span className={`text-sm font-semibold leading-none ${warnTone}`}>
            {pendingCount}
          </span>
        )}
      </button>
    );
  }

  // Cloud mode with auth failure: show re-sign-in prompt (checked BEFORE server failure
  // because auth requires user action, while server failures auto-resolve).
  if (hasAuthFailure) {
    const authFailContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldBaseClass} transition-colors cursor-pointer`
      : standaloneClass;

    return (
      <button
        type="button"
        onClick={handleClick}
        className={authFailContainerClass}
        title={t('syncStatus.authExpiredTitle', 'Session expired - tap to sign in again')}
        aria-label={t('syncStatus.authExpiredTitle', 'Session expired - tap to sign in again')}
      >
        <HiOutlineExclamationCircle className={`${iconClass} ${failTone}`} />
      </button>
    );
  }

  // Cloud mode with server failure: show temporary unavailable indicator
  if (hasServerFailure) {
    const serverFailContainerClass = isField
      ? `flex items-center justify-center ${containerClass} ${fieldBaseClass} transition-colors cursor-pointer`
      : standaloneClass;

    return (
      <button
        type="button"
        onClick={handleClick}
        className={serverFailContainerClass}
        title={t('syncStatus.serverUnavailableTitle', 'Server temporarily unavailable — will retry automatically')}
        aria-label={t('syncStatus.serverUnavailableTitle', 'Server temporarily unavailable — will retry automatically')}
      >
        <HiOutlineExclamationCircle className={`${iconClass} ${warnTone}`} />
      </button>
    );
  }

  // Cloud mode: icon with status below
  const getCloudConfig = () => {
    switch (state) {
      case 'synced':
        return {
          quiet: true,
          icon: isField
            ? <HiOutlineCloud className={quietIconClass} />
            : <HiOutlineCloud className={`${iconClass} text-win`} />,
          badge: <HiCheck className="w-4 h-4" />,
          badgeClass: 'text-win',
          title: t('syncStatus.syncedTitle', 'All data synced to cloud'),
        };

      case 'syncing':
        return {
          quiet: true,
          icon: isField
            ? <HiOutlineArrowPath className={`${quietIconClass} animate-spin`} />
            : <HiOutlineArrowPath className={`${iconClass} text-ink-2 animate-spin`} />,
          badge: null,
          badgeClass: '',
          title: t('syncStatus.syncingTitle', 'Syncing data to cloud...'),
        };

      case 'pending':
        return {
          quiet: false,
          icon: <HiOutlineCloud className={`${iconClass} ${warnTone}`} />,
          badge: pendingCount > 0 ? pendingCount : null,
          badgeClass: warnTone,
          title: t('syncStatus.pendingTitle', '{{count}} changes waiting to sync', { count: pendingCount }),
        };

      case 'error':
        return {
          quiet: false,
          icon: <HiOutlineExclamationCircle className={`${iconClass} ${failTone}`} />,
          badge: failedCount > 0 ? failedCount : '!',
          badgeClass: failTone,
          title: t('syncStatus.errorTitle', '{{count}} operations failed - tap to retry', { count: failedCount }),
        };

      case 'offline':
        return {
          quiet: true,
          icon: <HiOutlineSignalSlash className={isField ? quietIconClass : `${iconClass} text-ink-2`} />,
          badge: null,
          badgeClass: '',
          title: t('syncStatus.offlineTitle', 'No internet connection - changes will sync when online'),
        };

      default:
        return {
          quiet: true,
          icon: <HiOutlineCloud className={isField ? quietIconClass : `${iconClass} text-ink-2`} />,
          badge: null,
          badgeClass: '',
          title: t('syncStatus.cloudTitle', 'Data syncs to cloud'),
        };
    }
  };

  const config = getCloudConfig();

  // Field variant: unified background, colored icons only
  const cloudContainerClass = isField
    ? `flex items-center justify-center ${containerClass} ${config.quiet ? fieldQuietClass : fieldBaseClass} transition-colors cursor-pointer`
    : standaloneClass;

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cloudContainerClass}
      title={config.title}
      aria-label={config.title}
    >
      {config.icon}
      {/* Badge beside the icon: checkmark, count, or nothing (standalone variant only) */}
      {!isField && config.badge !== null && (
        <span className={`text-sm font-semibold leading-none ${config.badgeClass}`}>
          {config.badge}
        </span>
      )}
    </button>
  );
};

export default SyncStatusIndicator;
