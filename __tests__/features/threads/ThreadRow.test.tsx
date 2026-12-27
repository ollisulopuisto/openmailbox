import { StyleSheet } from 'react-native';
import { screen } from '@testing-library/react-native';

import { ThreadRow, type RowSurface } from '@/features/threads/components/ThreadRow';
import { formatListDate } from '@/utils/dates';
import i18n from '@/utils/i18n';

import { makeEmail, makeThread } from '../../helpers/fixtures';
import { renderWithProviders } from '../../helpers/render';

const surface = { style: {} } as unknown as RowSurface;

const weightOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).fontWeight;

describe('ThreadRow unread emphasis', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('sets an unread row apart with the date and the preview as well as the sender and subject', () => {
    const unread = makeThread({
      latest: makeEmail({ isSeen: false, subject: 'Unread subject', preview: 'Unread preview' }),
      unreadCount: 1,
    });
    renderWithProviders(<ThreadRow thread={unread} surface={surface} onOpen={() => {}} />);
    expect(weightOf('Unread preview')).toBe('500');
    expect(weightOf(formatListDate(unread.lastReceivedAt))).toBe('600');
  });

  it('leaves a read row at the regular weights', () => {
    const read = makeThread({
      latest: makeEmail({ isSeen: true, subject: 'Read subject', preview: 'Read preview' }),
      unreadCount: 0,
    });
    renderWithProviders(<ThreadRow thread={read} surface={surface} onOpen={() => {}} />);
    expect(weightOf('Read preview')).toBe('400');
    expect(weightOf(formatListDate(read.lastReceivedAt))).toBe('400');
  });
});
