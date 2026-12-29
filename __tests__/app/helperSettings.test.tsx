import { Alert } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';

import HelperSettingsScreen from '../../app/settings/helper';
import { redirectSystemPath } from '../../app/+native-intent';
import { pairHelper, PairingBusy, PairingRefused } from '@/features/sendLater/helperClient';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';

import { renderWithProviders } from '../helpers/render';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useLocalSearchParams: () => mockParams }));
jest.mock('@/features/sendLater/helperClient', () => ({
  ...jest.requireActual('@/features/sendLater/helperClient'),
  pairHelper: jest.fn(async () => []),
}));

describe('helper pairing link', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => jest.clearAllMocks());

  it('opens the helper settings', () => {
    const path = 'openmailbox://pair?helper=https%3A%2F%2Fhelper.example.ts.net&code=abc';
    expect(redirectSystemPath({ path, initial: true })).toBe('/settings/helper?helper=https%3A%2F%2Fhelper.example.ts.net&code=abc');
  });

  it('names the helper and connects only when asked, once', async () => {
    mockParams = { helper: 'https://helper.example.ts.net', code: 'abc' };
    renderWithProviders(<HelperSettingsScreen />);
    expect(screen.getByText('helper.example.ts.net')).toBeOnTheScreen();
    expect(pairHelper).not.toHaveBeenCalled();

    const connect = screen.getAllByRole('button', { name: 'Connect' });
    await act(async () => fireEvent.press(connect[connect.length - 1]));

    expect(pairHelper).toHaveBeenCalledWith('https://helper.example.ts.net', 'abc');
    expect(screen.queryByText(/Continue only if the code came from/)).toBeNull();
  });

  it('keeps the code for another try unless the helper refused it', async () => {
    mockParams = { helper: 'https://helper.example.ts.net', code: 'abc' };
    renderWithProviders(<HelperSettingsScreen />);
    const pressConnect = async () => {
      const connect = screen.getAllByRole('button', { name: 'Connect' });
      await act(async () => fireEvent.press(connect[connect.length - 1]));
    };
    (pairHelper as jest.Mock).mockRejectedValueOnce(new PairingBusy());
    await pressConnect();
    expect(screen.getByText(/Continue only if the code came from/)).toBeOnTheScreen();

    (pairHelper as jest.Mock).mockRejectedValueOnce(new PairingRefused());
    await pressConnect();
    expect(screen.queryByText(/Continue only if the code came from/)).toBeNull();
    expect(screen.getByText(/expired or was already used/)).toBeOnTheScreen();
  });

  it('offers a pasted link for confirmation, whatever the order of its parts', async () => {
    mockParams = {};
    renderWithProviders(<HelperSettingsScreen />);
    fireEvent.changeText(screen.getByLabelText('Address'), 'openmailbox://pair?code=Ab-9_x&helper=https%3A%2F%2Fhelper.example.ts.net\n');
    expect(screen.getByText('helper.example.ts.net')).toBeOnTheScreen();
    expect(screen.getByLabelText('Address').props.value).toBe('');
    expect(pairHelper).not.toHaveBeenCalled();

    const connect = screen.getAllByRole('button', { name: 'Connect' });
    await act(async () => fireEvent.press(connect[connect.length - 1]));
    expect(pairHelper).toHaveBeenCalledWith('https://helper.example.ts.net', 'Ab-9_x');
  });

  it('asks before replacing another helper, but not when renewing the same one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockParams = { helper: 'https://helper.example.ts.net', code: 'abc' };
    useSettingsStore.setState({ sendLaterHelperUrl: 'https://old.example.ts.net' });
    const view = renderWithProviders(<HelperSettingsScreen />);
    const pressConnect = async () => {
      const connect = screen.getAllByRole('button', { name: 'Connect' });
      await act(async () => fireEvent.press(connect[connect.length - 1]));
    };

    await pressConnect();
    expect(pairHelper).not.toHaveBeenCalled();
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe('Replace the Current Helper?');
    expect(message).toBe('old.example.ts.net will be replaced by helper.example.ts.net.');
    await act(async () => buttons?.find(({ style }) => style !== 'cancel')?.onPress?.());
    expect(pairHelper).toHaveBeenCalledTimes(1);
    view.unmount();

    useSettingsStore.setState({ sendLaterHelperUrl: 'https://helper.example.ts.net' });
    renderWithProviders(<HelperSettingsScreen />);
    await pressConnect();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(pairHelper).toHaveBeenCalledTimes(2);
    useSettingsStore.setState({ sendLaterHelperUrl: null });
    alert.mockRestore();
  });

  it('ignores a link to an unencrypted address', () => {
    mockParams = { helper: 'http://helper.example.com', code: 'abc' };
    renderWithProviders(<HelperSettingsScreen />);
    expect(screen.queryByText(/Continue only if the code came from/)).toBeNull();
  });
});
