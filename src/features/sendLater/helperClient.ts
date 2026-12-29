import Constants from 'expo-constants';

import { mailCore } from '@/core/mailCore';
import { deleteSecret, readSecret, saveSecret } from '@/core/secrets';
import { useSettingsStore } from '@/stores/settingsStore';

const HELPER_SECRET_ID = 'send-later-helper';

const REQUEST_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 180_000;

export type HelperJobState = 'queued' | 'retry' | 'sending' | 'sent' | 'cancelled' | 'failed' | 'outcome_unknown';

export interface HelperJob {
  id: string;
  state: HelperJobState;
  dueAt?: string;
}

export interface HelperSender {
  accountId: string;
  addresses: string[];
}

export interface HelperMessage {
  accountId: string;
  from: string;
  to: string[];
  rfc822: string;
  dueAt: string;
}

export interface HelperConnection {
  url: string;
  token: string;
}

export class HelperError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? 'helper unreachable' : `helper answered ${status}`);
    this.name = 'HelperError';
  }

  get refused(): boolean {
    return this.status !== null && this.status >= 400 && this.status < 500 && this.status !== 408;
  }
}

export class HelperTooOld extends Error {}

export class HelperInUse extends Error {}

export class PairingRefused extends Error {}

export class PairingBusy extends Error {}

export function normalizeHelperUrl(input: string): string | null {
  const text = input.trim();
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  const match = /^https:\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?\/?$/i.exec(address);
  if (!match) return null;
  const port = match[2] ? Number(match[2].slice(1)) : 443;
  return port >= 1 && port <= 65535 ? `https://${match[1].toLowerCase()}${match[2] ?? ''}` : null;
}

export interface PairingLink {
  helper?: string;
  code?: string;
}

export function parsePairingLink(text: string): PairingLink | null {
  const match = /^(?:openmailbox|com\.soluce\.openmailbox):\/\/\/?pair\/?\?(\S+)$/i.exec(text.trim());
  if (!match) return null;
  const parameters = new URLSearchParams(match[1]);
  return { helper: parameters.get('helper') ?? undefined, code: parameters.get('code') ?? undefined };
}

export async function savedConnection(): Promise<HelperConnection> {
  const url = useSettingsStore.getState().sendLaterHelperUrl;
  const token = url ? await readSecret(HELPER_SECRET_ID) : null;
  if (!url || !token) throw new HelperError(401);
  return { url, token };
}

async function request<Result>(
  { url, token }: { url: string; token?: string },
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  timeout = REQUEST_TIMEOUT_MS,
): Promise<Result> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${url}/v1${path}`, {
      ...init,
      credentials: 'omit',
      redirect: 'error',
      headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: controller.signal,
    });
    if (!response.ok) throw new HelperError(response.status);
    return ((await response.json()) as { data: Result }).data;
  } catch (error) {
    throw error instanceof HelperError ? error : new HelperError(null);
  } finally {
    clearTimeout(timer);
  }
}

export async function helperSenders(connection: HelperConnection): Promise<HelperSender[]> {
  try {
    return (await request<{ items: HelperSender[] }>(connection, '/scheduled-sends/senders')).items;
  } catch (error) {
    throw error instanceof HelperError && error.status === 404 ? new HelperTooOld() : error;
  }
}

function saveConnection({ url, token }: HelperConnection): Promise<void> {
  return saveSecret(HELPER_SECRET_ID, token).then(() => useSettingsStore.getState().setSendLaterHelperUrl(url));
}

async function requireFreeToConnect(url: string): Promise<void> {
  const current = useSettingsStore.getState().sendLaterHelperUrl;
  if (current !== null && current !== url && (await mailCore().scheduledSends()).length > 0) throw new HelperInUse();
}

export async function connectHelper(connection: HelperConnection): Promise<HelperSender[]> {
  await requireFreeToConnect(connection.url);
  const senders = await helperSenders(connection);
  await saveConnection(connection);
  return senders;
}

async function exchangeCode(url: string, code: string): Promise<string> {
  const deviceName = ['Open Mailbox', Constants.deviceName].filter(Boolean).join(' · ');
  try {
    const { token } = await request<{ token: string }>(
      { url },
      '/pairing/phone',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, deviceName }) },
    );
    return token;
  } catch (error) {
    if (!(error instanceof HelperError) || error.status === null) throw error;
    throw error.status === 429 ? new PairingBusy() : new PairingRefused();
  }
}

export async function pairHelper(url: string, code: string): Promise<HelperSender[]> {
  await requireFreeToConnect(url);
  const connection = { url, token: await exchangeCode(url, code) };
  const senders = await helperSenders(connection).catch(async (error: unknown) => {
    if (error instanceof HelperError && !error.refused) await saveConnection(connection);
    throw error;
  });
  await saveConnection(connection);
  return senders;
}

export async function disconnectHelper(): Promise<void> {
  await deleteSecret(HELPER_SECRET_ID);
  useSettingsStore.getState().setSendLaterHelperUrl(null);
}

export function helperSchedule(connection: HelperConnection, id: string, message: HelperMessage): Promise<HelperJob> {
  return request(
    connection,
    '/scheduled-sends',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id }, body: JSON.stringify(message) },
    UPLOAD_TIMEOUT_MS,
  );
}

export async function helperJob(connection: HelperConnection, id: string): Promise<HelperJob | null> {
  try {
    return await request<HelperJob>(connection, `/scheduled-sends/${id}`);
  } catch (error) {
    if (error instanceof HelperError && error.status === 404) return null;
    throw error;
  }
}

export function helperReschedule(connection: HelperConnection, id: string, at: Date): Promise<HelperJob> {
  return request(connection, `/scheduled-sends/${id}/reschedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dueAt: at.toISOString() }),
  });
}

export function helperCancel(connection: HelperConnection, id: string): Promise<HelperJob> {
  return request(connection, `/scheduled-sends/${id}/cancel`, { method: 'POST' });
}
