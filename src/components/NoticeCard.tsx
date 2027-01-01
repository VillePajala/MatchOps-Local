"use client";

import React from "react";
import { dialogActionsStyle, noticeCardStyle } from "@/styles/modalStyles";
import { noticeJustReplaced } from "./noticeStore";

interface NoticeCardProps {
  role: 'status' | 'region';
  /** Accessible name (role="region"). */
  label?: string;
  testId?: string;
  title?: React.ReactNode;
  children?: React.ReactNode;
  /** The buttons under the text: equal widths, over the whole card. */
  actions?: React.ReactNode;
  /** Placement only (the update card's height cap, and its place over a window). */
  style?: React.CSSProperties;
}

/** The one look of Home's notices: a navy card, one left edge (the match card's), equal buttons under the text. */
const NoticeCard: React.FC<NoticeCardProps> = ({ role, label, testId, title, children, actions, style }) => (
  <div
    role={role}
    aria-label={label}
    data-testid={testId}
    style={style}
    className={`${noticeCardStyle} flex flex-col gap-1.5 px-5 py-4`}
    // A double tap on the card before this one must not answer this one unread.
    onClickCapture={(e) => {
      if (!noticeJustReplaced()) return;
      e.preventDefault();
      e.stopPropagation();
    }}
  >
    {title && <span className="shrink-0 text-[0.9375rem] font-semibold leading-snug text-ink">{title}</span>}
    {children}
    {actions && <div className={`${dialogActionsStyle} mt-2.5 shrink-0`}>{actions}</div>}
  </div>
);

export default NoticeCard;
