import { useTranslation } from 'react-i18next';

import { TimeSheet } from '@/features/reminders/TimeSheet';
import { useScheduleTarget } from '@/features/sendLater/scheduleTarget';

export default function ScheduleScreen() {
  const { t } = useTranslation();
  const onPick = useScheduleTarget((state) => state.onPick);
  return <TimeSheet title={t('sendLater.title')} setLabel={t('sendLater.set')} onPick={(at) => onPick?.(at)} />;
}
