import { useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { useLocalSearchParams, useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Check, Link2, Unplug } from 'lucide-react-native';

import { useAccounts } from '@/core/hooks';
import { mailCore } from '@/core/mailCore';
import { SignInError } from '@/features/accounts/components/SignInError';
import { connectHelper, disconnectHelper, normalizeHelperUrl, pairHelper, parsePairingLink, PairingRefused, type HelperSender, type PairingLink } from '@/features/sendLater/helperClient';
import { describeSendLaterError } from '@/features/sendLater/sendLater';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { useSettingsStore } from '@/stores/settingsStore';
import { FormField, FormSection, IconButton, ListRow } from '@/ui/components';

export default function HelperSettingsScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const accounts = useAccounts();
  const openedLink = useLocalSearchParams<{ helper?: string; code?: string }>();
  const [pastedLink, setPastedLink] = useState<PairingLink | null>(null);
  const link = pastedLink ?? openedLink;
  const [usedCode, setUsedCode] = useState<string | null>(null);
  const linkedUrl = link.helper && link.code && link.code !== usedCode ? normalizeHelperUrl(link.helper) : null;
  const savedUrl = useSettingsStore((state) => state.sendLaterHelperUrl);
  const [address, setAddress] = useState(savedUrl ?? '');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [senders, setSenders] = useState<HelperSender[] | null>(null);

  const attempt = async (url: string, work: () => Promise<HelperSender[]>) => {
    setConnecting(true);
    setError(null);
    try {
      setSenders(await work());
      setAddress(url);
      setToken('');
    } catch (failure) {
      setError(describeSendLaterError(failure, t));
      return failure;
    } finally {
      setConnecting(false);
    }
  };

  const changeAddress = (text: string) => {
    const pasted = parsePairingLink(text);
    setError(null);
    if (!pasted) setAddress(text);
    else if (pasted.code && pasted.helper && normalizeHelperUrl(pasted.helper)) {
      setPastedLink(pasted);
      setAddress(savedUrl ?? '');
    } else setError(t('sendLater.errorAddress'));
  };

  const connect = async () => {
    const url = normalizeHelperUrl(address);
    if (url) await attempt(url, () => connectHelper({ url, token: token.trim() }));
    else setError(t('sendLater.errorAddress'));
  };

  const pair = async (url: string, code: string) => {
    const failure = await attempt(url, () => pairHelper(url, code));
    if (!failure || failure instanceof PairingRefused) setUsedCode(code);
    setAddress(useSettingsStore.getState().sendLaterHelperUrl ?? '');
  };

  const confirmPair = (url: string, code: string) => {
    if (!savedUrl || savedUrl === url) {
      void pair(url, code);
      return;
    }
    const current = savedUrl.replace('https://', '');
    const next = url.replace('https://', '');
    Alert.alert(t('sendLater.pairReplaceTitle'), t('sendLater.pairReplaceHint', { current, next }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('sendLater.pair'), style: 'destructive', onPress: () => void pair(url, code) },
    ]);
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
      {linkedUrl && link.code ? (
        <FormSection title={t('sendLater.pairTitle')} footer={t('sendLater.pairHint')}>
          <ListRow title={linkedUrl.replace('https://', '')} chevron={false} />
          <ListRow
            title={t('sendLater.pair')}
            leading={<Link2 size={22} color={colors.primary} />}
            chevron={false}
            disabled={connecting}
            onPress={() => confirmPair(linkedUrl, link.code ?? '')}
          />
        </FormSection>
      ) : null}
      <FormSection title={t('sendLater.helper')} footer={t('sendLater.helperHint')}>
        <FormField
          label={t('sendLater.address')}
          value={address}
          onChangeText={changeAddress}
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
