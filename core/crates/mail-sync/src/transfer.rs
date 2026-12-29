use std::collections::HashSet;

use mail_model::{
    CoreEvent, Error, FetchedMessage, Flags, Mailbox, MailboxRole, Result, now_millis,
};
use mail_store::MessageLocation;
use proto_imap::ImapConnection;
use tokio::sync::mpsc;

use crate::credentials;
use crate::operations::{
    self, MAX_ATTEMPTS, Operation, TransferStage, TransferTarget, TransferredMessage,
};
use crate::worker::{Command, Worker, fetched_message, gives_up, group_by_mailbox};

struct Original {
    raw: Vec<u8>,
    received_at: Option<i64>,
    flags: Flags,
}

impl Worker {
    pub(crate) async fn transfer(
        &mut self,
        operation_id: i64,
        changed_mailboxes: &mut HashSet<i64>,
    ) -> Result<()> {
        let operation = self.read_transfer(operation_id)?;
        let target = operations::transfer_target(&self.store, &operation)?;
        let messages = messages_of(operation);
        let mut destination = None;
        let mut copied = false;
        let result = self
            .transfer_messages(
                operation_id,
                messages,
                &target,
                &mut destination,
                &mut copied,
                changed_mailboxes,
            )
            .await;
        if let Some(connection) = destination {
            connection.logout().await;
        }
        if copied && let Some(commands) = self.commands_of(&target.account_id) {
            let _ = commands.send(Command::Sync {
                mailbox_ids: Some(vec![target.id]),
                force: false,
            });
        }
        result
    }

    async fn transfer_messages(
        &mut self,
        operation_id: i64,
        mut messages: Vec<TransferredMessage>,
        target: &Mailbox,
        destination: &mut Option<ImapConnection>,
        copied: &mut bool,
        changed_mailboxes: &mut HashSet<i64>,
    ) -> Result<()> {
        while let Some(message) = messages.first() {
            if message.stage != TransferStage::Copied {
                let located = self.locate_on_server(&message.locations).await?;
                let original = self.fetch_original(message, &located).await?;
                messages[0].locations = located;
                let outcome = self
                    .copy_to_destination(
                        operation_id,
                        &mut messages,
                        &original,
                        target,
                        destination,
                    )
                    .await;
                self.beat();
                if let Err(error) = outcome {
                    *destination = None;
                    self.destination_failed = true;
                    return Err(error);
                }
                *copied = true;
            }
            let trash = self
                .remove_originals(&messages[0], changed_mailboxes)
                .await?;
            let settled = messages.remove(0);
            self.store.settle_detached(
                operation_id,
                &payload_of(&messages, target),
                settled.email_id,
                trash,
            )?;
            self.events
                .mailboxes_changed(trash.into_iter().chain([target.id]));
        }
        Ok(())
    }

    fn read_transfer(&self, operation_id: i64) -> Result<Operation> {
        let payload = self
            .store
            .operation_payload(operation_id)?
            .ok_or(Error::NotFound)?;
        serde_json::from_str(&payload)
            .map_err(|_| Error::InvalidInput("unreadable operation".into()))
    }

    async fn fetch_original(
        &mut self,
        message: &TransferredMessage,
        located: &[operations::Source],
    ) -> Result<Original> {
        let source = located.first().ok_or(Error::NotFound)?;
        let uid = source.uid.ok_or(Error::NotFound)?;
        let remote_name = self.store.mailbox(source.mailbox_id)?.remote_name;
        let known_flags = self.store.email_flags(message.email_id)?;
        let (raw, received_at, flags) = self
            .with_imap(Some(&remote_name), async |connection| {
                let (raw, received_at) = connection.fetch_original(uid).await?;
                let flags = match known_flags {
                    Some(flags) => flags,
                    None => connection
                        .fetch_flags(&uid.to_string(), None)
                        .await?
                        .into_iter()
                        .find(|update| update.uid == uid)
                        .map(|update| update.flags)
                        .unwrap_or_default(),
                };
                Ok((raw, received_at, flags))
            })
            .await?;
        if message.message_id.is_some()
            && mail_mime::parse_summary(&raw, &[]).message_id != message.message_id
        {
            return Err(Error::NotFound);
        }
        Ok(Original {
            raw,
            received_at,
            flags,
        })
    }

    async fn copy_to_destination(
        &self,
        operation_id: i64,
        messages: &mut [TransferredMessage],
        original: &Original,
        target: &Mailbox,
        destination: &mut Option<ImapConnection>,
    ) -> Result<()> {
        if destination.is_none() {
            *destination = Some(self.connect_to(&target.account_id).await?);
        }
        let connection = destination.as_mut().ok_or(Error::NotFound)?;
        let message_id = messages[0].message_id.clone();
        let present = uids_with(connection, target, message_id.as_deref()).await?;
        let known_uids = match &messages[0].stage {
            TransferStage::Copying { known_uids } => known_uids.clone(),
            _ => present.clone(),
        };
        let arrived = present.iter().any(|uid| !known_uids.contains(uid));
        if !arrived {
            messages[0].stage = TransferStage::Copying {
                known_uids: known_uids.clone(),
            };
            self.store
                .save_operation_payload(operation_id, &payload_of(messages, target))?;
            connection
                .append_copy(
                    &target.remote_name,
                    original.flags,
                    original.received_at,
                    &original.raw,
                )
                .await?;
        }
        messages[0].stage = TransferStage::Copied;
        self.store
            .save_operation_payload(operation_id, &payload_of(messages, target))?;
        let shown = self
            .show_copy(connection, target, message_id.as_deref(), &known_uids)
            .await;
        if shown.is_err() {
            *destination = None;
        }
        Ok(())
    }

    async fn show_copy(
        &self,
        connection: &mut ImapConnection,
        target: &Mailbox,
        message_id: Option<&str>,
        known_uids: &[u32],
    ) -> Result<()> {
        let mut arrived = uids_with(connection, target, message_id).await?;
        arrived.retain(|uid| !known_uids.contains(uid));
        if arrived.is_empty() {
            return Ok(());
        }
        let copies: Vec<FetchedMessage> = connection
            .fetch_summaries(&arrived)
            .await?
            .into_iter()
            .map(fetched_message)
            .collect();
        self.store
            .insert_messages(&target.account_id, target.id, &copies)
    }

    async fn remove_originals(
        &mut self,
        message: &TransferredMessage,
        changed_mailboxes: &mut HashSet<i64>,
    ) -> Result<Option<i64>> {
        let trash = self
            .store
            .mailbox_by_role(&self.account.id, MailboxRole::Trash)?;
        let mut moved_to = None;
        for (mailbox_id, uids) in group_by_mailbox(&message.locations) {
            let source = self.store.mailbox(mailbox_id)?;
            let bin = trash.as_ref().filter(|trash| trash.id != source.id);
            self.with_imap(Some(&source.remote_name), async |connection| match bin {
                Some(trash) => connection.move_messages(&uids, &trash.remote_name).await,
                None => connection.delete_messages(&uids).await,
            })
            .await?;
            changed_mailboxes.insert(mailbox_id);
            if let Some(trash) = bin {
                changed_mailboxes.insert(trash.id);
                moved_to = Some(trash.id);
            }
        }
        Ok(moved_to)
    }

    async fn connect_to(&self, account_id: &str) -> Result<ImapConnection> {
        let peers = self.peers.upgrade().ok_or(Error::Cancelled)?;
        let (account, secret, tokens) = peers
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(account_id)
            .map(|peer| {
                (
                    peer.account.clone(),
                    peer.secret.clone(),
                    peer.tokens.clone(),
                )
            })
            .ok_or_else(|| Error::InvalidInput("the account is gone".into()))?;
        drop(peers);
        let credential = credentials::credential(&account, &secret, &tokens, &self.events).await?;
        proto_imap::connect(&account.imap, &account.username, &credential).await
    }

    fn commands_of(&self, account_id: &str) -> Option<mpsc::UnboundedSender<Command>> {
        self.peers
            .upgrade()?
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(account_id)
            .map(|peer| peer.commands.clone())
    }

    pub(crate) fn retry_transfer(
        &self,
        operation_id: i64,
        attempts: u32,
        error: &Error,
    ) -> Result<()> {
        let operation = self.read_transfer(operation_id)?;
        if attempts < MAX_ATTEMPTS && !gives_up(&operation, error, attempts) {
            return self.store.postpone_operation(
                operation_id,
                attempts,
                now_millis() + operations::backoff_ms(attempts),
                &error.to_string(),
                None,
            );
        }
        self.abandon_transfer(operation_id, error)?;
        self.events.emit(CoreEvent::OpFailed {
            account_id: self.account.id.clone(),
            message: error.to_string(),
        });
        Ok(())
    }

    pub(crate) fn abandon_transfer(&self, operation_id: i64, error: &Error) -> Result<()> {
        let locations: Vec<MessageLocation> = messages_of(self.read_transfer(operation_id)?)
            .into_iter()
            .flat_map(|message| message.locations)
            .map(MessageLocation::from)
            .collect();
        self.store
            .abandon_detached(operation_id, &error.to_string(), &locations)?;
        self.events
            .mailboxes_changed(locations.iter().map(|location| location.mailbox_id));
        Ok(())
    }
}

fn messages_of(operation: Operation) -> Vec<TransferredMessage> {
    match operation {
        Operation::Transfer { messages, .. } => messages,
        _ => Vec::new(),
    }
}

fn payload_of(messages: &[TransferredMessage], target: &Mailbox) -> String {
    operations::serialize(&Operation::Transfer {
        messages: messages.to_vec(),
        target: TransferTarget::from(target),
    })
}

async fn uids_with(
    connection: &mut ImapConnection,
    target: &Mailbox,
    message_id: Option<&str>,
) -> Result<Vec<u32>> {
    connection.select(&target.remote_name).await?;
    match message_id {
        Some(message_id) => connection.search_message_id(message_id).await,
        None => Ok(Vec::new()),
    }
}
