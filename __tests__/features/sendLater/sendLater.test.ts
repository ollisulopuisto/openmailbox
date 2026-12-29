import * as Notifications from 'expo-notifications';
import type { Draft } from '@openmailbox/mail-core';

import { mailCore } from '@/core/mailCore';
import { connectHelper, disconnectHelper, HelperError, HelperInUse, HelperTooOld, normalizeHelperUrl, pairHelper, PairingBusy, PairingRefused } from '@/features/sendLater/helperClient';
import {
  changeTime,
  DeliveryStarted,
  loadScheduled,
  retryScheduled,
  returnToDrafts,
  scheduleSend,
  SenderNotOnHelper,
  TimePassed,
} from '@/features/sendLater/sendLater';
import { useSettingsStore } from '@/stores/settingsStore';

const core = mailCore() as unknown as Record<string, jest.Mock>;
const fetchMock = jest.fn();
const URL_BASE = 'https://helper.example.ts.net';
const ROUTE_PATH = '/v1/scheduled-sends';
const AT = new Date(Date.now() + 3_600_000);
const SEND = { id: 'job-1', accountId: 'account-1', subject: 'Hello', recipients: [{ email: 'bob@example.com' }], dueAt: AT.getTime(), confirmed: false };
const SENDERS = { items: [{ accountId: 'helper-1', addresses: ['alice@example.com'] }] };
const DRAFT = { accountId: 'account-1' } as Draft;

type Answer = { status?: number; data?: unknown } | 'offline';
let answers: Record<string, Answer>;

const calls = (key: string) => fetchMock.mock.calls.filter(([url, init]) => `${init.method ?? 'GET'} ${url.split(ROUTE_PATH)[1]}` === key);

describe('send later', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockImplementation(async (url: string, init: { method?: string }) => {
      const answer = answers[`${init.method ?? 'GET'} ${url.includes(ROUTE_PATH) ? url.split(ROUTE_PATH)[1] : new URL(url).pathname}`] ?? { status: 404 };
      if (answer === 'offline') throw new TypeError('Network request failed');
      const status = answer.status ?? 200;
      return { ok: status < 300, status, json: async () => ({ data: answer.data }) };
    });
    answers = { 'GET /senders': { data: SENDERS } };
    core.prepareScheduledSend.mockResolvedValue(SEND);
    core.scheduledSends.mockResolvedValue([SEND]);
    core.scheduledSendPayload.mockResolvedValue({ from: 'alice@example.com', recipients: ['bob@example.com'], messageBase64: 'RnJvbTo=' });
    await connectHelper({ url: URL_BASE, token: 'secret' });
    fetchMock.mockClear();
  });

  afterAll(() => disconnectHelper());

  it('accepts only https addresses', () => {
    expect(normalizeHelperUrl(' Helper.example.ts.net/ ')).toBe(URL_BASE);
    expect(normalizeHelperUrl(`${URL_BASE}:8029`)).toBe(`${URL_BASE}:8029`);
    expect(normalizeHelperUrl(`${URL_BASE}:65535`)).toBe(`${URL_BASE}:65535`);
    expect(normalizeHelperUrl(`${URL_BASE}:0`)).toBeNull();
    expect(normalizeHelperUrl(`${URL_BASE}:65536`)).toBeNull();
    expect(normalizeHelperUrl('http://helper.example.ts.net')).toBeNull();
    expect(normalizeHelperUrl('https://user:pass@helper.example.ts.net')).toBeNull();
    expect(normalizeHelperUrl('https://helper.example.ts.net/path')).toBeNull();
  });

  it('keeps the previous connection when a new one fails', async () => {
    core.scheduledSends.mockResolvedValue([]);
    answers['GET /senders'] = { status: 401 };
    await expect(connectHelper({ url: 'https://other.example.com', token: 'wrong' })).rejects.toBeInstanceOf(HelperError);
    expect(useSettingsStore.getState().sendLaterHelperUrl).toBe(URL_BASE);
  });

  it('does not switch helpers while messages wait on the current one', async () => {
    await expect(connectHelper({ url: 'https://other.example.com', token: 'new' })).rejects.toBeInstanceOf(HelperInUse);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(connectHelper({ url: URL_BASE, token: 'renewed' })).resolves.toEqual(SENDERS.items);
  });

  it('exchanges a pairing code without a token and stores what it gets', async () => {
    answers['POST /v1/pairing/phone'] = { data: { token: 'phone-token' } };
    await expect(pairHelper(URL_BASE, 'one-time')).resolves.toEqual(SENDERS.items);

    const [[, exchange], [, check]] = fetchMock.mock.calls;
    expect(exchange.headers.Authorization).toBeUndefined();
    expect(JSON.parse(exchange.body)).toEqual({ code: 'one-time', deviceName: expect.stringContaining('Open Mailbox') });
    expect(check.headers.Authorization).toBe('Bearer phone-token');
  });

  it('keeps the old connection when the paired helper cannot schedule mail', async () => {
    core.scheduledSends.mockResolvedValue([]);
    answers['POST /v1/pairing/phone'] = { data: { token: 'phone-token' } };
    answers['GET /senders'] = { status: 404 };
    await expect(pairHelper('https://other.example.com', 'one-time')).rejects.toBeInstanceOf(HelperTooOld);
    expect(useSettingsStore.getState().sendLaterHelperUrl).toBe(URL_BASE);
    await scheduleSend(DRAFT, 'alice@example.com', AT).catch(() => undefined);
    expect(fetchMock.mock.lastCall?.[1].headers.Authorization).toBe('Bearer secret');
  });

  it('keeps the token of a spent code when the helper goes quiet after the exchange', async () => {
    answers['POST /v1/pairing/phone'] = { data: { token: 'phone-token' } };
    answers['GET /senders'] = 'offline';
    await expect(pairHelper(URL_BASE, 'one-time')).rejects.toBeInstanceOf(HelperError);
    answers['GET /senders'] = { data: SENDERS };
    await scheduleSend(DRAFT, 'alice@example.com', AT).catch(() => undefined);
    expect(fetchMock.mock.lastCall?.[1].headers.Authorization).toBe('Bearer phone-token');
  });

  it('tells a busy helper from a spent pairing code', async () => {
    answers['POST /v1/pairing/phone'] = { status: 429 };
    await expect(pairHelper(URL_BASE, 'one-time')).rejects.toBeInstanceOf(PairingBusy);
    answers['POST /v1/pairing/phone'] = 'offline';
    await expect(pairHelper(URL_BASE, 'one-time')).rejects.toBeInstanceOf(HelperError);
  });

  it.each([401, 403, 500])('keeps the connection when a pairing code is refused with %d', async (status) => {
    answers['POST /v1/pairing/phone'] = { status };
    await expect(pairHelper(URL_BASE, 'old')).rejects.toBeInstanceOf(PairingRefused);
    await scheduleSend(DRAFT, 'alice@example.com', AT).catch(() => undefined);
    expect(fetchMock.mock.lastCall?.[1].headers.Authorization).toBe('Bearer secret');
  });

  it('spends no pairing code on another helper while messages wait', async () => {
    await expect(pairHelper('https://other.example.com', 'one-time')).rejects.toBeInstanceOf(HelperInUse);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says when the helper predates the sender list', async () => {
    answers['GET /senders'] = { status: 404 };
    await expect(connectHelper({ url: URL_BASE, token: 'secret' })).rejects.toBeInstanceOf(HelperTooOld);
  });

  it('never follows a redirect with the token', async () => {
    answers['POST '] = { data: { id: 'job-1', state: 'queued' } };
    await scheduleSend(DRAFT, 'alice@example.com', AT);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) expect(init.redirect).toBe('error');
  });

  it('schedules the prepared message under its own key and confirms it', async () => {
    answers['POST '] = { data: { id: 'job-1', state: 'queued' } };

    await expect(scheduleSend(DRAFT, 'Alice@example.com', AT)).resolves.toBe('scheduled');

    const [[, init]] = calls('POST ');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer secret', 'Idempotency-Key': 'job-1' });
    expect(JSON.parse(init.body)).toEqual({
      accountId: 'helper-1',
      from: 'alice@example.com',
      to: ['bob@example.com'],
      rfc822: 'RnJvbTo=',
      dueAt: AT.toISOString(),
    });
    expect(core.confirmScheduledSend).toHaveBeenCalledWith('job-1');
  });

  it('prepares nothing when the helper is unreachable or lacks the sender', async () => {
    await expect(scheduleSend(DRAFT, 'other@example.com', AT)).rejects.toBeInstanceOf(SenderNotOnHelper);
    answers['GET /senders'] = 'offline';
    await expect(scheduleSend(DRAFT, 'alice@example.com', AT)).rejects.toBeInstanceOf(HelperError);
    expect(core.prepareScheduledSend).not.toHaveBeenCalled();
  });

  it('discards the message when the helper refuses it', async () => {
    answers['POST '] = { status: 400 };
    await expect(scheduleSend(DRAFT, 'alice@example.com', AT)).rejects.toBeInstanceOf(HelperError);
    expect(core.discardScheduledSend).toHaveBeenCalledWith('job-1');
  });

  it.each<Answer>(['offline', { status: 500 }])('keeps an unanswered message as unconfirmed (%p)', async (answer) => {
    answers['POST '] = answer;
    await expect(scheduleSend(DRAFT, 'alice@example.com', AT)).resolves.toBe('unconfirmed');
    expect(core.discardScheduledSend).not.toHaveBeenCalled();
    expect(core.confirmScheduledSend).not.toHaveBeenCalled();
  });

  it('completes sent messages and confirms those that did arrive', async () => {
    core.scheduledSends.mockResolvedValue([SEND, { ...SEND, id: 'job-2', confirmed: true }, { ...SEND, id: 'job-3' }]);
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'queued' } };
    answers['GET /job-2'] = { data: { id: 'job-2', state: 'sent' } };

    const items = await loadScheduled();

    expect(items.map(({ send, state }) => [send.id, state])).toEqual([['job-1', 'scheduled'], ['job-3', 'missing']]);
    expect(core.confirmScheduledSend.mock.calls).toEqual([['job-1']]);
    expect(core.completeScheduledSend.mock.calls).toEqual([['job-2']]);
  });

  it('takes over a time that was changed on the helper', async () => {
    const moved = AT.getTime() + 60_000;
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'queued', dueAt: new Date(moved).toISOString() } };
    expect((await loadScheduled())[0].send.dueAt).toBe(moved);
    expect(core.moveScheduledSend).toHaveBeenCalledWith('job-1', moved);
  });

  it('changes the time on the helper before its own', async () => {
    const at = new Date(AT.getTime() + 60_000);
    answers['POST /job-1/reschedule'] = 'offline';
    await expect(changeTime({ send: SEND, state: 'scheduled' }, at)).rejects.toBeInstanceOf(HelperError);
    answers['POST /job-1/reschedule'] = { status: 409 };
    await expect(changeTime({ send: SEND, state: 'scheduled' }, at)).rejects.toBeInstanceOf(DeliveryStarted);
    await expect(changeTime({ send: SEND, state: 'scheduled' }, new Date(Date.now() - 1))).rejects.toBeInstanceOf(TimePassed);
    expect(core.moveScheduledSend).not.toHaveBeenCalled();

    answers['POST /job-1/reschedule'] = { data: { id: 'job-1', state: 'queued' } };
    await changeTime({ send: SEND, state: 'scheduled' }, at);
    expect(JSON.parse(calls('POST /job-1/reschedule').at(-1)?.[1].body)).toEqual({ dueAt: at.toISOString() });
    expect(core.moveScheduledSend).toHaveBeenCalledWith('job-1', at.getTime());
  });

  it('gives a message that never arrived a new time and hands it over', async () => {
    const at = new Date(AT.getTime() + 60_000);
    answers['POST '] = { data: { id: 'job-1', state: 'queued' } };
    await changeTime({ send: { ...SEND, dueAt: Date.now() - 1 }, state: 'missing' }, at);
    expect(JSON.parse(calls('POST ')[0][1].body).dueAt).toBe(at.toISOString());
  });

  it('tells once about a message that was not sent', async () => {
    useSettingsStore.setState({ notificationsEnabled: true, notifiedSendProblems: ['gone'] });
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'failed' } };
    await loadScheduled();
    await loadScheduled();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect((Notifications.scheduleNotificationAsync as jest.Mock).mock.calls[0][0]).toMatchObject({
      identifier: 'send-problem-job-1',
      content: { body: 'Hello', data: { screen: 'scheduled' } },
    });
    expect(useSettingsStore.getState().notifiedSendProblems).toEqual(['job-1']);
  });

  it('tells again about a problem whose notification could not be shown', async () => {
    useSettingsStore.setState({ notificationsEnabled: true, notifiedSendProblems: [] });
    core.scheduledSends.mockResolvedValue([SEND, { ...SEND, id: 'job-2' }]);
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'failed' } };
    answers['GET /job-2'] = { data: { id: 'job-2', state: 'failed' } };
    (Notifications.scheduleNotificationAsync as jest.Mock).mockRejectedValueOnce(new Error('not now'));
    await loadScheduled();
    expect(useSettingsStore.getState().notifiedSendProblems).toEqual(['job-2']);
    await loadScheduled();
    expect(useSettingsStore.getState().notifiedSendProblems).toEqual(['job-2', 'job-1']);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(3);
  });

  it('warns about a message the helper has lost, but not one still to be handed over', async () => {
    useSettingsStore.setState({ notificationsEnabled: true, notifiedSendProblems: [] });
    core.scheduledSends.mockResolvedValue([
      { ...SEND, confirmed: true },
      { ...SEND, id: 'job-2', confirmed: false },
    ]);
    answers['GET /job-1'] = { status: 404 };
    answers['GET /job-2'] = { status: 404 };
    await loadScheduled();
    expect(useSettingsStore.getState().notifiedSendProblems).toEqual(['job-1']);
  });

  it('stays quiet about messages that wait, cannot be checked or are muted', async () => {
    useSettingsStore.setState({ notificationsEnabled: true, notifiedSendProblems: [] });
    answers['GET /job-1'] = 'offline';
    await loadScheduled();
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'queued' } };
    await loadScheduled();
    useSettingsStore.setState({ notificationsEnabled: false });
    answers['GET /job-1'] = { data: { id: 'job-1', state: 'failed' } };
    await loadScheduled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    useSettingsStore.setState({ notificationsEnabled: true });
  });

  it('still lists the messages when the helper is unreachable', async () => {
    answers['GET /job-1'] = 'offline';
    expect(await loadScheduled()).toEqual([{ send: SEND, state: 'unchecked' }]);
  });

  it('keeps the message when a retry is refused', async () => {
    answers['POST '] = { status: 409 };
    await expect(retryScheduled(SEND)).rejects.toBeInstanceOf(HelperError);
    expect(core.discardScheduledSend).not.toHaveBeenCalled();
  });

  it('never retries once the time has passed', async () => {
    await expect(retryScheduled({ ...SEND, dueAt: Date.now() - 1 })).rejects.toBeInstanceOf(TimePassed);
    expect(calls('POST ')).toHaveLength(0);
  });

  it('never uploads the same message twice at once', async () => {
    answers['POST '] = { data: { id: 'job-1', state: 'queued' } };
    await Promise.all([retryScheduled(SEND), retryScheduled(SEND)]);
    expect(calls('POST ')).toHaveLength(1);
  });

  it('returns a cancelled message to Drafts', async () => {
    answers['POST /job-1/cancel'] = { data: { id: 'job-1', state: 'cancelled' } };
    await returnToDrafts({ send: SEND, state: 'scheduled' });
    expect(core.restoreScheduledSend).toHaveBeenCalledWith('job-1');
  });

  it('does not restore a message whose delivery started or whose cancel went unanswered', async () => {
    answers['POST /job-1/cancel'] = { status: 409 };
    await expect(returnToDrafts({ send: SEND, state: 'scheduled' })).rejects.toBeInstanceOf(DeliveryStarted);
    answers['POST /job-1/cancel'] = 'offline';
    await expect(returnToDrafts({ send: SEND, state: 'unchecked' })).rejects.toBeInstanceOf(HelperError);
    expect(core.restoreScheduledSend).not.toHaveBeenCalled();
  });
});
