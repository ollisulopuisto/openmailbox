import type { ScheduledSend } from '@openmailbox/mail-core';

export type ScheduledState = 'scheduled' | 'uploading' | 'sending' | 'failed' | 'uncertain' | 'cancelled' | 'missing' | 'unchecked';

export interface ScheduledItem {
  send: ScheduledSend;
  state: ScheduledState;
}

export function isProblem({ send, state }: ScheduledItem): boolean {
  return state === 'failed' || state === 'uncertain' || (state === 'missing' && (send.confirmed || send.dueAt <= Date.now()));
}
