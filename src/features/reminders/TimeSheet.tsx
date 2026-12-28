import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Clock, Moon, Sunrise, X, type LucideIcon } from 'lucide-react-native';

import { FormSection, IconButton, ListRow, ScreenHeader, Typography, ViewContainer } from '@/ui/components';
import { NATIVE_CHROME } from '@/ui/nativeChrome';
import { formatReminderTime } from '@/utils/dates';

import { CustomTimePicker } from './CustomTimePicker';
import { reminderPresets, type ReminderPresetId } from './presets';

const PRESET_ICONS: Record<ReminderPresetId, LucideIcon> = {
  inAnHour: Clock,
  tonight: Moon,
  tomorrow: Sunrise,
  nextWeek: CalendarDays,
};

interface TimeSheetProps {
  title: string;
  setLabel: string;
  caption?: string;
  onPick: (at: Date) => void;
}

export function TimeSheet({ title, setLabel, caption, onPick }: TimeSheetProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [now] = useState(() => new Date());
  const close = () => router.back();
  const choose = (at: Date) => {
    close();
    onPick(at);
  };
  const presets = reminderPresets(now);

  const content = (
    <ScrollView contentContainerStyle={styles.scroll} contentInsetAdjustmentBehavior="automatic">
      {caption ? (
        <Typography variant="caption" color={colors.textSecondary} numberOfLines={1} style={styles.who}>
          {caption}
        </Typography>
      ) : null}
      <FormSection>
        {presets.map(({ id, at }) => {
          const Icon = PRESET_ICONS[id];
          return (
            <ListRow
              key={id}
              title={t(`reminders.${id}`)}
              detail={formatReminderTime(at.getTime())}
              leading={<Icon size={22} color={colors.primary} />}
              chevron={false}
              onPress={() => choose(at)}
            />
          );
        })}
      </FormSection>
      <CustomTimePicker minimum={now} initial={presets[presets.length - 1].at} onPick={choose} setLabel={setLabel} />
    </ScrollView>
  );

  if (NATIVE_CHROME) {
    return (
      <>
        {content}
        <Stack.Screen options={{ title }} />
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel={t('common.cancel')} onPress={close} />
        </Stack.Toolbar>
      </>
    );
  }

  return (
    <ViewContainer grouped>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <ScreenHeader
          title={title}
          right={
            <IconButton round size={40} accessibilityLabel={t('common.cancel')} onPress={close}>
              <X size={20} color={colors.text} />
            </IconButton>
          }
        />
        {content}
      </SafeAreaView>
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { paddingTop: 8, paddingBottom: 40, paddingHorizontal: 16, gap: 24 },
  who: { paddingHorizontal: 4 },
});
