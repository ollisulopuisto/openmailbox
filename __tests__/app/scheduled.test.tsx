import { Alert } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';

import ScheduledScreen from '../../app/scheduled';
import { loadScheduled, retryScheduled, returnToDrafts } from '@/features/sendLater/sendLater';
import { queryClient } from '@/core/queryClient';
import i18n from '@/utils/i18n';

import { renderWithProviders } from '../helpers/render';

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useFocusEffect: jest.fn() }));
jest.mock('@/features/sendLater/sendLater', () => ({
  ...jest.requireActual('@/features/sendLater/sendLater'),
  loadScheduled: jest.fn(),
  retryScheduled: jest.fn(async () => undefined),
  returnToDrafts: jest.fn(async () => undefined),
}));

const send = { id: 'job-1', accountId: 'account-1', subject: 'Quarterly report', recipients: [{ email: 'bob@example.com' }], dueAt: Date.now() + 3_600_000, confirmed: true };
const show = async (state: string) => {
  (loadScheduled as jest.Mock).mockResolvedValue([{ send, state }]);
  renderWithProviders(<ScheduledScreen />);
  await screen.findByText('Quarterly report');
};
const press = (name: string) => act(async () => fireEvent.press(screen.getByRole('button', { name })));

describe('scheduled messages', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    jest.clearAllMocks();
    queryClient.clear();
  });

  it('moves a scheduled message to Drafts', async () => {
    await show('scheduled');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    await press('Move to Drafts');
    expect(returnToDrafts).toHaveBeenCalledWith({ send, state: 'scheduled' });
  });

  it('offers to retry a message that never arrived', async () => {
    await show('missing');
    await press(i18n.t('common.retry'));
    expect(retryScheduled).toHaveBeenCalledWith(send);
  });

  it('asks before restoring a message that may have been sent', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await show('uncertain');
    await press('Move to Drafts');
    expect(alert).toHaveBeenCalledWith('It May Have Been Sent', expect.any(String), expect.any(Array));
    expect(returnToDrafts).not.toHaveBeenCalled();
  });

  it('offers nothing while a message is being sent', async () => {
    await show('sending');
    expect(screen.queryByRole('button', { name: 'Move to Drafts' })).toBeNull();
  });
});
