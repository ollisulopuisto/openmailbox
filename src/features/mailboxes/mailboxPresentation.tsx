import { Archive, File, Folder, Inbox, Mails, Send, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react-native';
import { MailboxRole, type Mailbox } from '@openmailbox/mail-core';
import type { TFunction } from 'i18next';

const ROLE_ICONS: Record<MailboxRole, LucideIcon> = {
  [MailboxRole.Inbox]: Inbox,
  [MailboxRole.Sent]: Send,
  [MailboxRole.Drafts]: File,
  [MailboxRole.Trash]: Trash2,
  [MailboxRole.Junk]: ShieldAlert,
  [MailboxRole.Archive]: Archive,
  [MailboxRole.All]: Mails,
  [MailboxRole.Flagged]: Star,
};

const ROLE_LABELS: Record<MailboxRole, string> = {
  [MailboxRole.Inbox]: 'mailboxes.roles.inbox',
  [MailboxRole.Sent]: 'mailboxes.roles.sent',
  [MailboxRole.Drafts]: 'mailboxes.roles.drafts',
  [MailboxRole.Trash]: 'mailboxes.roles.trash',
  [MailboxRole.Junk]: 'mailboxes.roles.junk',
  [MailboxRole.Archive]: 'mailboxes.roles.archive',
  [MailboxRole.All]: 'mailboxes.roles.all',
  [MailboxRole.Flagged]: 'mailboxes.roles.flagged',
};

export function mailboxIcon(mailbox: Mailbox): LucideIcon {
  return mailbox.role === undefined ? Folder : ROLE_ICONS[mailbox.role];
}

export function mailboxName(mailbox: Mailbox, t: TFunction): string {
  return mailbox.role === undefined ? mailbox.name : t(ROLE_LABELS[mailbox.role]);
}

export interface FolderRow {
  mailbox: Mailbox;
  parent: boolean;
}

export function visibleFolders(mailboxes: Mailbox[], collapsedIds: string[]): FolderRow[] {
  const byId = new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox]));
  const children = new Map<string, Mailbox[]>();
  for (const mailbox of mailboxes) {
    if (!mailbox.parentId) continue;
    const siblings = children.get(mailbox.parentId) ?? [];
    siblings.push(mailbox);
    children.set(mailbox.parentId, siblings);
  }
  const collapsed = new Set(collapsedIds);
  const emitted = new Set<string>();
  const rows: FolderRow[] = [];
  const emit = (mailbox: Mailbox): void => {
    emitted.add(mailbox.id);
    const hasChildren = children.has(mailbox.id);
    rows.push({ mailbox, parent: hasChildren });
    if (collapsed.has(mailbox.id)) return;
    for (const child of children.get(mailbox.id) ?? []) {
      if (!emitted.has(child.id)) emit(child);
    }
  };
  for (const mailbox of mailboxes) {
    const parentInList = mailbox.parentId ? byId.has(mailbox.parentId) : false;
    if (!emitted.has(mailbox.id) && !parentInList) emit(mailbox);
  }
  return rows;
}

export function isInAllInboxes(mailbox: Mailbox): boolean {
  return mailbox.role === MailboxRole.Inbox || mailbox.inUnified;
}

export function canShowInAllInboxes(mailbox: Mailbox): boolean {
  return mailbox.role === undefined && mailbox.selectable;
}

export function mailboxBadge(mailbox: Mailbox): number {
  if (mailbox.role === MailboxRole.Drafts) return mailbox.totalCount;
  if (mailbox.role === MailboxRole.Sent || mailbox.role === MailboxRole.Trash || mailbox.role === MailboxRole.All) return 0;
  return mailbox.unreadCount;
}
