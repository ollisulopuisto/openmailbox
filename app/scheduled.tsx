import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect, useRouter, useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Clock, FilePenLine, RotateCw } from 'lucide-react-native';

import { queryKeys } from '@/core/queryClient';
import {
  changeTime,
  describeSendLaterError,
  loadScheduled,
  refreshScheduled,
  retryScheduled,
  returnToDrafts,
} from '@/features/sendLater/sendLater';
import type { ScheduledItem } from '@/features/sendLater/scheduledItem';
import { useScheduleTarget } from '@/features/sendLater/scheduleTarget';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { EmptyState, FormSection, ListRow } from '@/ui/components';
import { displayName } from '@/utils/addresses';
import { formatReminderTime } from '@/utils/dates';

export default function ScheduledScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const scheduled = useQuery({ queryKey: queryKeys.scheduledSends, queryFn: loadScheduled });
  const [busy, setBusy] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      refreshScheduled().catch(() => undefined);
    }, []),
  );

  const run = async (item: ScheduledItem, work: () => Promise<void>) => {
    setBusy(item.send.id);
    try {
      await work();
    } catch (error) {
      Alert.alert(t('sendLater.actionFailed'), describeSendLaterError(error, t));
    } finally {
      setBusy(null);
    }
  };
  const pickTime = (item: ScheduledItem) => {
    useScheduleTarget.setState({ onPick: (at) => void run(item, () => changeTime(item, at)) });
    router.push('/schedule');
  };
  const restore = (item: ScheduledItem) => {
    if (item.state !== 'uncertain') return void run(item, () => returnToDrafts(item));
    Alert.alert(t('sendLater.uncertainTitle'), t('sendLater.uncertainHint'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('sendLater.toDrafts'), onPress: () => void run(item, () => returnToDrafts(item)) },
    ]);
  };

  const items = scheduled.data ?? [];
  return (
    <SettingsPage title={t('sendLater.mailbox')}>
      {items.length === 0 ? (
        <EmptyState
          loading={scheduled.isLoading}
          icon={<CalendarClock />}
          title={scheduled.isLoading ? '' : t('sendLater.empty')}
          description={scheduled.isLoading ? undefined : t('sendLater.emptyHint')}
        />
      ) : null}
      {items.map((item) => (
        <FormSection
          key={item.send.id}
          title={item.send.recipients.map((recipient) => displayName(recipient)).join(', ')}
          footer={item.state === 'scheduled' ? undefined : t(`sendLater.state.${item.state}`)}
        >
          <ListRow
            title={item.send.subject || t('reader.noSubject')}
            detail={formatReminderTime(item.send.dueAt)}
            leading={<CalendarClock size={22} color={item.state === 'scheduled' ? colors.primary : colors.warning} />}
            chevron={false}
          />
          {item.state === 'missing' && item.send.dueAt > Date.now() ? (
            <ListRow
              title={t('common.retry')}
              leading={<RotateCw size={22} color={colors.primary} />}
              chevron={false}
              disabled={busy !== null}
              onPress={() => void run(item, () => retryScheduled(item.send))}
            />
          ) : null}
          {item.state === 'scheduled' || item.state === 'missing' ? (
            <ListRow
              title={t('sendLater.changeTime')}
              leading={<Clock size={22} color={colors.primary} />}
              chevron={false}
              disabled={busy !== null}
              onPress={() => pickTime(item)}
            />
          ) : null}
          {item.state === 'sending' || item.state === 'uploading' ? null : (
            <ListRow
              title={t('sendLater.toDrafts')}
              leading={<FilePenLine size={22} color={colors.primary} />}
              chevron={false}
              disabled={busy !== null}
              onPress={() => restore(item)}
            />
          )}
        </FormSection>
      ))}
    </SettingsPage>
  );
}
