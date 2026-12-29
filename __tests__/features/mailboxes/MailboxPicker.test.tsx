import { fireEvent, screen } from '@testing-library/react-native';
import { MailboxRole } from '@openmailbox/mail-core';

import { queryClient, queryKeys } from '@/core/queryClient';
import { MailboxPicker } from '@/features/mailboxes/components/MailboxPicker';
import i18n from '@/utils/i18n';

import { makeAccount, makeMailbox } from '../../helpers/fixtures';
import { renderWithProviders } from '../../helpers/render';

describe('MailboxPicker', () => {
  beforeAll(() => i18n.changeLanguage('en'));

  beforeEach(() => {
    queryClient.setQueryData(queryKeys.accounts, [makeAccount({ id: 'account-2', email: 'work@example.com' }), makeAccount()]);
    queryClient.setQueryData(queryKeys.mailboxes, [
      makeMailbox(),
      makeMailbox({ id: 'archive', name: 'Archive', role: MailboxRole.Archive }),
      makeMailbox({ id: 'projects', name: 'Projets', role: undefined, selectable: false }),
      makeMailbox({ id: 'clients', name: 'Clients', role: undefined, depth: 1, parentId: 'projects' }),
      makeMailbox({ id: 'other-inbox', accountId: 'account-2', name: 'INBOX' }),
      makeMailbox({ id: 'other-receipts', accountId: 'account-2', name: 'Kuitit äidille', role: undefined }),
    ]);
  });

  it("lists the folders of every account, the thread's own account first", () => {
    renderWithProviders(
      <MailboxPicker accountId="account-1" excludeMailboxId="mailbox-inbox" visible onSelect={jest.fn()} onClose={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Archive' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Clients' })).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Inbox' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Kuitit äidille' })).toBeOnTheScreen();
    expect(screen.getAllByText(/@EXAMPLE\.COM$/).map((heading) => heading.props.children)).toEqual(['ALICE@EXAMPLE.COM', 'WORK@EXAMPLE.COM']);
    expect(screen.getByText('Projets')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Projets' })).toBeNull();
  });

  it('returns the folder picked', () => {
    const onSelect = jest.fn();
    renderWithProviders(
      <MailboxPicker accountId="account-1" excludeMailboxId="mailbox-inbox" visible onSelect={onSelect} onClose={jest.fn()} />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Clients' }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'clients' }));
  });

  const search = (query: string) => fireEvent.changeText(screen.getByLabelText('Search folders'), query);
  const found = () => screen.queryAllByRole('button').map((button) => button.props.accessibilityLabel).filter((label) => label !== 'Close');

  it('narrows the folders of every account down to the typed name', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    renderWithProviders(<MailboxPicker accountId="account-1" excludeMailboxId="mailbox-inbox" visible onSelect={onSelect} onClose={onClose} />);
    search('AIDI kuit');
    expect(found()).toEqual(['Kuitit äidille']);
    search('inbox');
    expect(found()).toEqual(['Inbox']);
    search('projets');
    expect(found()).toEqual(['Clients']);
    expect(screen.getByText('Projets')).toBeOnTheScreen();
    search('nothing like this');
    expect(found()).toEqual([]);
    expect(screen.getByText('No Results')).toBeOnTheScreen();
    search('kuitit');
    fireEvent.press(screen.getByRole('button', { name: 'Kuitit äidille' }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'other-receipts', accountId: 'account-2' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByLabelText('Search folders').props.value).toBe('');
  });

  it('shows no account heading when there is only one account', () => {
    queryClient.setQueryData(queryKeys.accounts, [makeAccount()]);
    renderWithProviders(<MailboxPicker accountId="account-1" visible onSelect={jest.fn()} onClose={jest.fn()} />);
    expect(screen.queryByText('ALICE@EXAMPLE.COM')).toBeNull();
  });
});
