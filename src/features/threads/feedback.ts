import type { LucideIcon } from 'lucide-react-native';

import type { FeedbackFamily, Theme } from '@/theme';

import type { ThreadActionId } from './threadActions';

export const STRIP_HOLD_MS = 300;
export const STRIP_FINAL_HOLD_MS = 900;
export const STRIP_WIPE_MS = 280;
export const COLLAPSE_DURATION_MS = 200;
export const COLLAPSE_LEAD_MS = 80;

export type FeedbackMotion = 'left' | 'right' | 'curtain' | 'thrown';

export interface StripSpec {
  family: FeedbackFamily;
  label: string;
  Icon: LucideIcon;
  motion: FeedbackMotion;
  final?: boolean;
}

export const ACTION_FEEDBACK_FAMILY: Partial<Record<ThreadActionId, FeedbackFamily>> = {
  archive: 'done',
  move: 'sorted',
  moveToInbox: 'sorted',
  notJunk: 'sorted',
  delete: 'thrown',
  junk: 'refused',
  remind: 'time',
  removeReminder: 'time',
  snooze: 'time',
  unsnooze: 'time',
};

export const ACTION_FEEDBACK_LABEL: Partial<Record<ThreadActionId, string>> = {
  archive: 'undo.archived',
  delete: 'undo.trashed',
  junk: 'undo.movedToJunk',
  moveToInbox: 'undo.movedToInbox',
  notJunk: 'undo.movedToInbox',
};

export function familyMotion(family: FeedbackFamily): FeedbackMotion {
  if (family === 'thrown') return 'thrown';
  if (family === 'refused') return 'curtain';
  if (family === 'time') return 'right';
  return 'left';
}

export function stripMotionForSwipe(family: FeedbackFamily, side: 'left' | 'right'): FeedbackMotion {
  if (side === 'left') return 'right';
  return family === 'thrown' ? 'thrown' : 'left';
}

const MARK_COLORS: Partial<Record<ThreadActionId, string>> = {
  reply: '#0a84ff',
  flag: '#ff9500',
  unflag: '#ff9500',
};

const FALLBACK_SWIPE_COLOR = '#8e8e93';

export function swipeActionColor(action: ThreadActionId, theme: Theme): string {
  const family = ACTION_FEEDBACK_FAMILY[action];
  if (family) return theme.feedback[family].color;
  if (action === 'markRead' || action === 'markUnread') return theme.colors.primary;
  return MARK_COLORS[action] ?? FALLBACK_SWIPE_COLOR;
}

export function swipeActionIconColor(theme: Theme): string {
  return theme.dark ? '#000000' : '#ffffff';
}
