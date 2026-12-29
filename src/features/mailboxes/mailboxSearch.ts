import type { Mailbox } from '@openmailbox/mail-core';

import { foldText, terms } from '@/utils/highlight';

export interface FoundMailbox {
  mailbox: Mailbox;
  parents: string;
}

function ancestorsOf(mailbox: Mailbox, byId: Map<string, Mailbox>): Mailbox[] {
  const ancestors: Mailbox[] = [];
  let parent = mailbox.parentId ? byId.get(mailbox.parentId) : undefined;
  while (parent && !ancestors.includes(parent)) {
    ancestors.unshift(parent);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return ancestors;
}

export function searchMailboxes(mailboxes: Mailbox[], query: string, nameOf: (mailbox: Mailbox) => string): FoundMailbox[] {
  const wanted = terms(query);
  const byId = new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox]));
  return mailboxes
    .filter((mailbox) => mailbox.selectable)
    .map((mailbox) => ({ mailbox, ancestors: ancestorsOf(mailbox, byId) }))
    .filter(({ mailbox, ancestors }) => {
      const path = foldText([...ancestors, mailbox].flatMap((folder) => [nameOf(folder), folder.name]).join('\n'));
      return wanted.every((term) => path.includes(term));
    })
    .map(({ mailbox, ancestors }) => ({ mailbox, parents: ancestors.map(nameOf).join(' / ') }));
}
