import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { NEW_MAIL_CHANNEL, type NotificationData } from '@/services/notifications';
import { useSettingsStore } from '@/stores/settingsStore';
import i18n from '@/utils/i18n';

import { isProblem, type ScheduledItem } from './scheduledItem';

export async function notifyProblems(items: ScheduledItem[]): Promise<void> {
  const { notificationsEnabled, notifiedSendProblems, setNotifiedSendProblems } = useSettingsStore.getState();
  if (!notificationsEnabled) return;
  const problems = items.filter(isProblem);
  const unannounced = problems.filter(({ send }) => !notifiedSendProblems.includes(send.id));
  const stillOpen = notifiedSendProblems.filter((id) =>
    items.some((item) => item.send.id === id && (item.state === 'unchecked' || isProblem(item))),
  );
  if (unannounced.length === 0 && stillOpen.length === notifiedSendProblems.length) return;
  setNotifiedSendProblems([...stillOpen, ...unannounced.map(({ send }) => send.id)]);
  const data: NotificationData = { screen: 'scheduled' };
  for (const { send, state } of unannounced) {
    await Notifications.scheduleNotificationAsync({
      identifier: `send-problem-${send.id}`,
      content: {
        title: i18n.t(state === 'uncertain' ? 'sendLater.uncertainTitle' : 'sendLater.notSent'),
        body: send.subject || i18n.t('reader.noSubject'),
        sound: true,
        data,
      },
      trigger: Platform.OS === 'android' ? { channelId: NEW_MAIL_CHANNEL } : null,
    }).catch(() => {
      const announced = useSettingsStore.getState().notifiedSendProblems;
      setNotifiedSendProblems(announced.filter((id) => id !== send.id));
    });
  }
}
