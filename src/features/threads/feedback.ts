import type { FeedbackFamily, Theme } from '@/theme';

import type { ThreadActionId } from './threadActions';

export const ACTION_FEEDBACK_FAMILY: Partial<Record<ThreadActionId, FeedbackFamily>> = {
  archive: 'done',
  move: 'sorted',
  moveToInbox: 'sorted',
  notJunk: 'sorted',
  delete: 'thrown',
  junk: 'refused',
  remind: 'time',
  removeReminder: 'time',
};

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
