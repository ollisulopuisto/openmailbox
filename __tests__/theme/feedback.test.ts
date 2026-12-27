import { ACTION_FEEDBACK_FAMILY, swipeActionColor, swipeActionIconColor } from '@/features/threads/feedback';
import { darkTheme, lightTheme, type FeedbackFamily } from '@/theme';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const [bright, dark] = [luminance(foreground), luminance(background)].sort((first, second) => second - first);
  return (bright + 0.05) / (dark + 0.05);
}

const FAMILIES: FeedbackFamily[] = ['done', 'sorted', 'thrown', 'refused', 'time', 'unmarked'];

describe('feedback colours', () => {
  it.each([['light', lightTheme], ['dark', darkTheme]] as const)('gives every family a distinct colour in %s mode', (_mode, theme) => {
    const colors = FAMILIES.map((family) => theme.feedback[family].color);
    expect(new Set(colors).size).toBe(FAMILIES.length);
  });

  it.each([['light', lightTheme], ['dark', darkTheme]] as const)('passes text contrast on every strip and final strip in %s mode', (_mode, theme) => {
    for (const family of FAMILIES) {
      const entry = theme.feedback[family];
      if (entry.strip) expect(contrast(theme.colors.text, entry.strip)).toBeGreaterThanOrEqual(8);
      if (entry.finalStrip && entry.finalText) expect(contrast(entry.finalText, entry.finalStrip)).toBeGreaterThanOrEqual(5.4);
    }
  });

  it('uses white icons in light mode and black icons in dark mode with accessible contrast', () => {
    expect(swipeActionIconColor(lightTheme)).toBe('#ffffff');
    expect(swipeActionIconColor(darkTheme)).toBe('#000000');
    for (const family of FAMILIES) {
      expect(contrast(lightTheme.feedback[family].icon, lightTheme.feedback[family].color)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(darkTheme.feedback[family].icon, darkTheme.feedback[family].color)).toBeGreaterThanOrEqual(8);
    }
  });

  it('maps leaving actions and reminders to distinct family colours, including junk', () => {
    expect(ACTION_FEEDBACK_FAMILY.archive).toBe('done');
    expect(ACTION_FEEDBACK_FAMILY.move).toBe('sorted');
    expect(ACTION_FEEDBACK_FAMILY.moveToInbox).toBe('sorted');
    expect(ACTION_FEEDBACK_FAMILY.notJunk).toBe('sorted');
    expect(ACTION_FEEDBACK_FAMILY.delete).toBe('thrown');
    expect(ACTION_FEEDBACK_FAMILY.junk).toBe('refused');
    expect(ACTION_FEEDBACK_FAMILY.remind).toBe('time');
    expect(ACTION_FEEDBACK_FAMILY.removeReminder).toBe('time');
    expect(swipeActionColor('junk', lightTheme)).toBe(lightTheme.feedback.refused.color);
    expect(swipeActionColor('archive', darkTheme)).toBe(darkTheme.feedback.done.color);
    expect(swipeActionColor('flag', lightTheme)).toBe('#ff9500');
    expect(swipeActionColor('markRead', lightTheme)).toBe(lightTheme.colors.primary);
  });
});
