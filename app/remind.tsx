import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

import { TimeSheet } from '@/features/reminders/TimeSheet';
import { useReminderTarget } from '@/features/reminders/reminderTarget';
import { setReminder, snoozeThread } from '@/features/reminders/reminders';
import { displayName } from '@/utils/addresses';

export default function RemindScreen() {
  const { t } = useTranslation();
  const { thread, snooze, onSnoozed } = useReminderTarget();

  if (!thread) return null;

  const pick = (at: Date) => {
    if (snooze) {
      snoozeThread(thread, at)
        .then(onSnoozed)
        .catch(() => Alert.alert(t('snooze.failed')));
    } else {
      setReminder(thread, at).catch(() => undefined);
    }
  };
  const sender = displayName(thread.latest.from[0]) || t('threads.unknownSender');

  return (
    <TimeSheet
      title={t(snooze ? 'snooze.title' : 'reminders.title')}
      setLabel={t(snooze ? 'snooze.set' : 'reminders.set')}
      caption={`${sender} · ${thread.latest.subject || t('reader.noSubject')}`}
      onPick={pick}
    />
  );
}
