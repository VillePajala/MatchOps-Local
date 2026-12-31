"use client";

import React from "react";
import { noticeCardStyle } from "@/styles/modalStyles";
import { noticeJustReplaced } from "./noticeStore";

interface NoticeCardProps {
  role: 'status' | 'region';
  /** Accessible name (role="region"). */
  label?: string;
  testId?: string;
  title?: React.ReactNode;
  children?: React.ReactNode;
  /** The buttons, on the right under the text. */
  actions?: React.ReactNode;
  /** Placement only (the update card's height cap, and its place over a window). */
  style?: React.CSSProperties;
}

/** The one look of Home's notices: a navy card, title on the left, buttons on the right. */
const NoticeCard: React.FC<NoticeCardProps> = ({ role, label, testId, title, children, actions, style }) => (
  <div
    role={role}
    aria-label={label}
    data-testid={testId}
    style={style}
    className={`${noticeCardStyle} flex flex-col gap-1.5 px-4 py-3`}
    // A double tap on the card before this one must not answer this one unread.
    onClickCapture={(e) => {
      if (!noticeJustReplaced()) return;
      e.preventDefault();
      e.stopPropagation();
    }}
  >
    {title && <span className="shrink-0 text-[0.9375rem] font-semibold leading-snug text-ink">{title}</span>}
    {children}
    {actions && <div className="mt-0.5 flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
  </div>
);

export default NoticeCard;
