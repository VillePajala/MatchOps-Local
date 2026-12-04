import type { TFunction } from 'i18next';
import type { ClubActionError } from '@/club/clubActions';

/** The message for a refused club action. Plain, never server detail. */
export function clubActionErrorText(error: ClubActionError, t: TFunction): string {
  switch (error) {
    case 'paused':
      return t('clubActions.errors.paused', 'The club is paused. Nothing can be changed until it is active again.');
    case 'invalid_email':
      return t('clubActions.errors.invalidEmail', 'Check the email address.');
    case 'already_coach':
      return t('clubActions.errors.alreadyCoach', 'This person already coaches the team.');
    case 'already_invited':
      return t('clubActions.errors.alreadyInvited', 'This email already has an open invitation to the team.');
    case 'already_requested':
      return t('clubActions.errors.alreadyRequested', 'You have already asked to join this team.');
    case 'too_soon':
      return t('clubActions.errors.tooSoon', 'Your earlier request was declined. You can ask again after 7 days.');
    case 'not_pending':
      return t('clubActions.errors.notPending', 'This has already been handled.');
    case 'not_valid':
      return t('clubActions.errors.notValid', 'The invitation is no longer valid.');
    case 'not_found':
      return t('clubActions.errors.notFound', 'Not found. It may have been removed.');
    case 'rate_limited':
      return t('clubActions.errors.rateLimited', 'Too many attempts. Try again later.');
    case 'offline':
      return t('clubActions.errors.offline', 'A network connection is needed.');
    default:
      return t('clubActions.errors.failed', 'Something went wrong. Try again.');
  }
}

/**
 * What a coach is told before joining a club team (plan 2.1 / 7.2): the
 * team's data belongs to the club, and nothing recorded there is private.
 */
export function clubPrivacyText(t: TFunction): string {
  return t(
    'clubActions.privacy',
    "The team's data belongs to the club. The club user and the team's other coaches see everything you record for the team. If you leave or are removed, you lose access and the data stays with the team. Keep personal notes outside the app.",
  );
}
