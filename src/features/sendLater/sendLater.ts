import type { TFunction } from 'i18next';
import type { Draft, ScheduledSend } from '@openmailbox/mail-core';

import { mailCore } from '@/core/mailCore';
import { requestNotificationPermission } from '@/services/notifications';
import { queryClient, queryKeys } from '@/core/queryClient';

import { notifyProblems } from './problems';
import type { ScheduledItem, ScheduledState } from './scheduledItem';
import {
  HelperError,
  HelperInUse,
  HelperTooOld,
  PairingBusy,
  PairingRefused,
  helperCancel,
  helperJob,
  helperReschedule,
  helperSchedule,
  helperSenders,
  savedConnection,
  type HelperConnection,
  type HelperJob,
} from './helperClient';

export class SenderNotOnHelper extends Error {
  constructor(readonly address: string) {
    super('sender not on helper');
    this.name = 'SenderNotOnHelper';
  }
}

export class DeliveryStarted extends Error {}

export class TimePassed extends Error {}

const STATES: Record<Exclude<HelperJob['state'], 'sent'>, ScheduledState> = {
  queued: 'scheduled',
  retry: 'scheduled',
  sending: 'sending',
  failed: 'failed',
  outcome_unknown: 'uncertain',
  cancelled: 'cancelled',
};

const uploading = new Set<string>();

export function refreshScheduled(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.scheduledSends });
}

async function upload(connection: HelperConnection, send: ScheduledSend, helperAccountId?: string): Promise<void> {
  if (uploading.has(send.id)) return;
  uploading.add(send.id);
  try {
    const { from, recipients, messageBase64 } = await mailCore().scheduledSendPayload(send.id);
    const accountId = helperAccountId ?? (await accountOnHelper(connection, from));
    await helperSchedule(connection, send.id, {
      accountId,
      from,
      to: recipients,
      rfc822: messageBase64,
      dueAt: new Date(send.dueAt).toISOString(),
    });
    await mailCore().confirmScheduledSend(send.id).catch(() => undefined);
  } finally {
    uploading.delete(send.id);
  }
}

async function accountOnHelper(connection: HelperConnection, from: string): Promise<string> {
  const senders = await helperSenders(connection);
  const match = senders.find(({ addresses }) => addresses.some((address) => address.toLowerCase() === from.toLowerCase()));
  if (!match) throw new SenderNotOnHelper(from);
  return match.accountId;
}

export async function scheduleSend(draft: Draft, from: string, at: Date): Promise<'scheduled' | 'unconfirmed'> {
  const connection = await savedConnection();
  const helperAccountId = await accountOnHelper(connection, from);
  const send = await mailCore().prepareScheduledSend(draft, at.getTime());
  try {
    await upload(connection, send, helperAccountId);
  } catch (error) {
    if (error instanceof HelperError && !error.refused) return 'unconfirmed';
    await mailCore().discardScheduledSend(send.id);
    throw error;
  } finally {
    refreshScheduled().catch(() => undefined);
  }
  requestNotificationPermission().catch(() => undefined);
  return 'scheduled';
}

async function check(connection: HelperConnection, send: ScheduledSend): Promise<ScheduledItem | null> {
  if (uploading.has(send.id)) return { send, state: 'uploading' };
  const job = await helperJob(connection, send.id);
  if (!job) return { send, state: 'missing' };
  if (!send.confirmed) await mailCore().confirmScheduledSend(send.id);
  if (job.state === 'sent') {
    await mailCore().completeScheduledSend(send.id);
    return null;
  }
  const helperDueAt = job.dueAt ? Date.parse(job.dueAt) : NaN;
  const dueAt = Number.isFinite(helperDueAt) ? helperDueAt : send.dueAt;
  if (dueAt !== send.dueAt) await mailCore().moveScheduledSend(send.id, dueAt);
  return { send: { ...send, dueAt, confirmed: true }, state: STATES[job.state] ?? 'uncertain' };
}

export async function loadScheduled(): Promise<ScheduledItem[]> {
  const sends = await mailCore().scheduledSends();
  if (sends.length === 0) return [];
  const connection = await savedConnection().catch(() => null);
  const items = await Promise.all(
    sends.map(async (send): Promise<ScheduledItem | null> => {
      const unchecked: ScheduledItem = { send, state: 'unchecked' };
      return connection ? check(connection, send).catch(() => unchecked) : unchecked;
    }),
  );
  const waiting = items.filter((item): item is ScheduledItem => item !== null);
  await notifyProblems(waiting).catch(() => undefined);
  return waiting;
}

export async function retryScheduled(send: ScheduledSend): Promise<void> {
  try {
    if (send.dueAt <= Date.now()) throw new TimePassed();
    await upload(await savedConnection(), send);
  } finally {
    await refreshScheduled();
  }
}

export async function changeTime({ send, state }: ScheduledItem, at: Date): Promise<void> {
  try {
    if (at.getTime() <= Date.now()) throw new TimePassed();
    const connection = await savedConnection();
    if (state === 'missing') {
      await mailCore().moveScheduledSend(send.id, at.getTime());
      await upload(connection, { ...send, dueAt: at.getTime() });
      return;
    }
    await helperReschedule(connection, send.id, at).catch((error: unknown) => {
      throw error instanceof HelperError && error.status === 409 ? new DeliveryStarted() : error;
    });
    await mailCore().moveScheduledSend(send.id, at.getTime());
  } finally {
    await refreshScheduled();
  }
}

export async function returnToDrafts({ send, state }: ScheduledItem): Promise<void> {
  try {
    if (state !== 'failed' && state !== 'cancelled' && state !== 'uncertain') {
      await helperCancel(await savedConnection(), send.id).catch((error: unknown) => {
        if (!(error instanceof HelperError)) throw error;
        if (error.status === 409) throw new DeliveryStarted();
        if (error.status !== 404) throw error;
      });
    }
    await mailCore().restoreScheduledSend(send.id);
  } finally {
    await refreshScheduled();
  }
}

export function describeSendLaterError(error: unknown, t: TFunction): string {
  if (error instanceof SenderNotOnHelper) return t('sendLater.errorSender', { email: error.address });
  if (error instanceof HelperInUse) return t('sendLater.disconnectBlocked');
  if (error instanceof PairingBusy) return t('sendLater.errorBusy');
  if (error instanceof PairingRefused) return t('sendLater.errorCode');
  if (error instanceof HelperTooOld) return t('sendLater.errorTooOld');
  if (error instanceof TimePassed) return t('sendLater.errorTimePassed');
  if (error instanceof DeliveryStarted) return t('sendLater.errorStarted');
  if (!(error instanceof HelperError)) return String(error);
  if (error.status === 401 || error.status === 403) return t('sendLater.errorToken');
  return error.refused ? t('sendLater.errorRefused') : t('sendLater.errorUnreachable');
}
