'use client';

/**
 * The two cards of a view that has nothing to show (style guide, "Empty and
 * failed views"): `EmptyCard` when there IS nothing, `FailedCard` when it could
 * not be read or opened. Three states, never mixed up: while data is loading
 * the view shows its loading line, not one of these.
 */
import React from 'react';
import type { IconType } from 'react-icons';
import { HiOutlineExclamationTriangle } from 'react-icons/hi2';
import { cardStyle, primaryButtonStyle, secondaryButtonStyle, subtextStyle } from '@/styles/modalStyles';

export interface StateCardAction {
  label: string;
  onClick: () => void;
  icon?: IconType;
  disabled?: boolean;
  testId?: string;
}

interface StateCardProps {
  title: string;
  /** One line: what will be here, or what to do now. */
  body?: string;
  action?: StateCardAction;
  /** Already inside a card or a sheet: the same content without its own surface. */
  plain?: boolean;
  /** The card is the whole view (an empty Home tab): the hero surface, a bigger icon and title. */
  hero?: boolean;
  testId?: string;
}

const LAYOUT = 'flex flex-col items-center gap-3 text-center font-ui';

const ActionButton: React.FC<{ action: StateCardAction; className: string }> = ({ action, className }) => {
  const Icon = action.icon;
  return (
    <button type="button" onClick={action.onClick} disabled={action.disabled} className={className} data-testid={action.testId}>
      {Icon && <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />}
      {action.label}
    </button>
  );
};

const StateCard: React.FC<
  StateCardProps & {
    icon?: IconType;
    iconTone: string;
    secondAction?: StateCardAction;
    children?: React.ReactNode;
    role?: 'alert';
  }
> = ({ icon: Icon, iconTone, title, body, action, secondAction, children, plain, hero, testId, role }) => (
  <div className={`${plain ? '' : hero ? 's1-hero s1-hero-quiet' : cardStyle} ${LAYOUT} px-5! py-6!`} role={role} data-testid={testId}>
    {Icon && (hero ? (
      <span className="s1-disc h-19! w-19!" aria-hidden="true"><Icon className="h-10 w-10" /></span>
    ) : (
      <Icon className={`h-9 w-9 ${iconTone}`} aria-hidden="true" />
    ))}
    <h3 className={`max-w-full text-balance break-words font-display ${hero ? 'text-[1.75rem]' : 'text-[22px]'} font-bold leading-tight text-ink`}>{title}</h3>
    {body && <p className={`${subtextStyle} max-w-[34ch] text-balance`}>{body}</p>}
    {action && <ActionButton action={action} className={`${primaryButtonStyle} w-full`} />}
    {secondAction && <ActionButton action={secondAction} className={`${secondaryButtonStyle} w-full`} />}
    {children}
  </div>
);

/**
 * Nothing here (yet): icon, title, one line and the one next action, when the
 * app already has it. `quiet` is the small form for "nothing matches" and for
 * a view whose actions are right beside it: one line and an outlined button.
 */
export const EmptyCard: React.FC<
  StateCardProps & {
    icon?: IconType;
    quiet?: boolean;
    /** A second, equal way forward (league or tournament). */
    secondAction?: StateCardAction;
    /** A quiet extra under the button (the Treenit video link). */
    children?: React.ReactNode;
  }
> = ({ quiet = false, ...props }) => {
  if (!quiet) return <StateCard {...props} iconTone="text-ink-2" />;
  const { title, action, plain, testId } = props;
  return (
    <div className={`${plain ? '' : cardStyle} ${LAYOUT}`} role="status" data-testid={testId}>
      <p className="max-w-full break-words text-[15px] leading-snug text-ink-2">{title}</p>
      {action && <ActionButton action={action} className={secondaryButtonStyle} />}
    </div>
  );
};

/** Could not be read or opened: what failed, never why in technical words. */
export const FailedCard: React.FC<StateCardProps> = (props) => (
  <StateCard {...props} icon={HiOutlineExclamationTriangle} iconTone="text-loss" role="alert" />
);
