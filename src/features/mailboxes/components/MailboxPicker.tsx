import { useState } from 'react';
import { View } from 'react-native';
import { useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Mailbox } from '@openmailbox/mail-core';

import { useAccounts, useMailboxes } from '@/core/hooks';
import { accountName } from '@/features/accounts/accountName';
import { useSettingsStore } from '@/stores/settingsStore';
import { FormSection, ListRow, Sheet, TextField, Typography } from '@/ui/components';

import { mailboxIcon, mailboxName } from '../mailboxPresentation';
import { searchMailboxes } from '../mailboxSearch';

interface MailboxPickerProps {
  accountId?: string;
  excludeMailboxId?: string;
  visible: boolean;
  onSelect: (mailbox: Mailbox) => void;
  onClose: () => void;
}

export function MailboxPicker({ accountId, excludeMailboxId, visible, onSelect, onClose }: MailboxPickerProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const accounts = useAccounts();
  const accountNames = useSettingsStore((s) => s.accountNames);
  const mailboxes = useMailboxes();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';

  const accountIds = accountId ? [...new Set([accountId, ...accounts.map((account) => account.id)])] : [];
  const sections = accountIds
    .map((id) => {
      const account = accounts.find((candidate) => candidate.id === id);
      const folders = mailboxes.filter((mailbox) => mailbox.accountId === id);
      const listed = searching
        ? searchMailboxes(folders, query, (mailbox) => mailboxName(mailbox, t))
        : folders.map((mailbox) => ({ mailbox, parents: '' }));
      return {
        id,
        title: account && accounts.length > 1 ? accountName(account, accountNames) : undefined,
        folders: listed.filter(({ mailbox }) => mailbox.id !== excludeMailboxId),
      };
    })
    .filter(({ folders }) => folders.length > 0);

  const close = () => {
    setQuery('');
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      onClose={close}
      title={t('threads.move')}
      toolbar={
        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder={t('mailboxes.searchFolders')}
          accessibilityLabel={t('mailboxes.searchFolders')}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
        />
      }
    >
      {sections.map(({ id, title, folders }) => (
        <FormSection key={id} title={title}>
          {folders.map(({ mailbox, parents }) => {
            const Icon = mailboxIcon(mailbox);
            return (
              <ListRow
                key={mailbox.id}
                title={mailboxName(mailbox, t)}
                subtitle={parents}
                disabled={!mailbox.selectable}
                chevron={false}
                onPress={() => {
                  close();
                  onSelect(mailbox);
                }}
                leading={
                  <View style={{ paddingLeft: searching ? 0 : Math.min(mailbox.depth, 3) * 18 }}>
                    <Icon size={22} color={mailbox.selectable ? colors.primary : colors.textTertiary} />
                  </View>
                }
              />
            );
          })}
        </FormSection>
      ))}
      {searching && sections.length === 0 ? (
        <Typography variant="body2" color="secondary" style={{ textAlign: 'center', paddingVertical: 24 }}>
          {t('search.noResults')}
        </Typography>
      ) : null}
    </Sheet>
  );
}
