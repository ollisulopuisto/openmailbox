import { useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Check, Unplug } from 'lucide-react-native';

import { useAccounts } from '@/core/hooks';
import { mailCore } from '@/core/mailCore';
import { SignInError } from '@/features/accounts/components/SignInError';
import { connectHelper, disconnectHelper, normalizeHelperUrl, type HelperSender } from '@/features/sendLater/helperClient';
import { describeSendLaterError } from '@/features/sendLater/sendLater';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { useSettingsStore } from '@/stores/settingsStore';
import { FormField, FormSection, IconButton, ListRow } from '@/ui/components';

export default function HelperSettingsScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const accounts = useAccounts();
  const savedUrl = useSettingsStore((state) => state.sendLaterHelperUrl);
  const [address, setAddress] = useState(savedUrl ?? '');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [senders, setSenders] = useState<HelperSender[] | null>(null);

  const connect = async () => {
    const url = normalizeHelperUrl(address);
    if (!url) {
      setError(t('sendLater.errorAddress'));
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      setSenders(await connectHelper({ url, token: token.trim() }));
      setAddress(url);
      setToken('');
    } catch (failure) {
      setError(describeSendLaterError(failure, t));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    if ((await mailCore().scheduledSends()).length > 0) {
      Alert.alert(t('sendLater.disconnectBlocked'));
      return;
    }
    await disconnectHelper();
    setAddress('');
    setSenders(null);
  };

  const available = new Set(senders?.flatMap((sender) => sender.addresses.map((email) => email.toLowerCase())));

  return (
    <SettingsPage
      title={t('sendLater.title')}
      right={
        connecting ? (
          <ActivityIndicator color={colors.textSecondary} />
        ) : (
          <IconButton round glass size={40} accessibilityLabel={t('sendLater.connect')} disabled={!address.trim() || !token.trim()} onPress={connect}>
            <Check size={20} color={colors.primary} />
          </IconButton>
        )
      }
    >
      {error ? <SignInError message={error} /> : null}
      <FormSection title={t('sendLater.helper')} footer={t('sendLater.helperHint')}>
        <FormField
          label={t('sendLater.address')}
          value={address}
          onChangeText={setAddress}
          placeholder="https://name.tailnet.ts.net"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <FormField
          label={t('sendLater.token')}
          value={token}
          onChangeText={setToken}
          placeholder={savedUrl ? '••••••••' : undefined}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          secureTextEntry
        />
      </FormSection>
      {senders ? (
        <FormSection title={t('sendLater.senders')}>
          {accounts.map((account) => (
            <ListRow
              key={account.id}
              title={account.email}
              detail={available.has(account.email.toLowerCase()) ? undefined : t('sendLater.senderMissing')}
              trailing={available.has(account.email.toLowerCase()) ? <Check size={18} color={colors.primary} /> : undefined}
              chevron={false}
            />
          ))}
        </FormSection>
      ) : null}
      {savedUrl ? (
        <FormSection>
          <ListRow
            title={t('sendLater.disconnect')}
            leading={<Unplug size={22} color={colors.danger} />}
            chevron={false}
            onPress={() => void disconnect()}
          />
        </FormSection>
      ) : null}
    </SettingsPage>
  );
}
