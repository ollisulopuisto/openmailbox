use std::collections::BTreeMap;

use mail_model::{Flags, Result};
use rusqlite::{OptionalExtension, Transaction, params};

use crate::emails::{adjust_counts, remove_orphans, thread_ids_of};
use crate::operations::insert_operation;
use crate::threads::refresh_threads;
use crate::{MessageLocation, StorageResult, Store};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetachedEmail {
    pub email_id: i64,
    pub message_id: Option<String>,
    pub locations: Vec<MessageLocation>,
}

pub struct Reattachment {
    pub locations: Vec<MessageLocation>,
    pub remaining_payload: Option<String>,
}

fn adjust_for(
    transaction: &Transaction,
    mailbox_id: i64,
    email_id: i64,
    direction: i64,
) -> Result<()> {
    let seen: bool = transaction
        .prepare_cached("SELECT is_seen FROM email WHERE id = ?1")
        .storage()?
        .query_row([email_id], |row| row.get(0))
        .storage()?;
    adjust_counts(
        transaction,
        mailbox_id,
        direction,
        direction * i64::from(!seen),
    )
}

fn reattach(transaction: &Transaction, locations: &[MessageLocation]) -> Result<()> {
    let mut link = transaction
        .prepare_cached(
            "INSERT INTO email_mailbox (mailbox_id, email_id, uid)
             SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM email WHERE id = ?2)
               AND EXISTS (SELECT 1 FROM mailbox WHERE id = ?1)
             ON CONFLICT DO NOTHING",
        )
        .storage()?;
    let mut sync_again = transaction
        .prepare_cached("UPDATE mailbox SET synced_at = NULL WHERE id = ?1")
        .storage()?;
    for location in locations {
        let linked = link
            .execute(params![
                location.mailbox_id,
                location.email_id,
                location.uid
            ])
            .storage()?;
        if linked > 0 {
            adjust_for(transaction, location.mailbox_id, location.email_id, 1)?;
        }
        sync_again.execute([location.mailbox_id]).storage()?;
    }
    let email_ids: Vec<i64> = locations.iter().map(|location| location.email_id).collect();
    refresh_threads(transaction, &thread_ids_of(transaction, &email_ids)?)
}

impl Store {
    pub fn detach_emails(
        &self,
        account_id: &str,
        sources: &[(i64, Vec<i64>)],
        kind: &str,
        payload: impl FnOnce(&[DetachedEmail]) -> String,
        not_before: i64,
    ) -> Result<bool> {
        self.write(|transaction| {
            let mut detached: BTreeMap<i64, DetachedEmail> = BTreeMap::new();
            let mut unlink = transaction
                .prepare_cached(
                    "DELETE FROM email_mailbox WHERE mailbox_id = ?1 AND email_id = ?2 RETURNING uid",
                )
                .storage()?;
            for (mailbox_id, email_ids) in sources {
                for email_id in email_ids {
                    let unlinked: Option<Option<u32>> = unlink
                        .query_row(params![mailbox_id, email_id], |row| row.get(0))
                        .optional()
                        .storage()?;
                    let Some(uid) = unlinked else { continue };
                    adjust_for(transaction, *mailbox_id, *email_id, -1)?;
                    let message_id = transaction
                        .query_row("SELECT message_id FROM email WHERE id = ?1", [email_id], |row| row.get(0))
                        .storage()?;
                    detached
                        .entry(*email_id)
                        .or_insert_with(|| DetachedEmail { email_id: *email_id, message_id, locations: vec![] })
                        .locations
                        .push(MessageLocation { email_id: *email_id, mailbox_id: *mailbox_id, uid });
                }
            }
            if detached.is_empty() {
                return Ok(false);
            }
            let email_ids: Vec<i64> = detached.keys().copied().collect();
            refresh_threads(transaction, &thread_ids_of(transaction, &email_ids)?)?;
            let detached: Vec<DetachedEmail> = detached.into_values().collect();
            insert_operation(transaction, account_id, kind, &payload(&detached), &[], not_before)?;
            Ok(true)
        })
    }

    pub fn reattach_waiting(
        &self,
        account_id: &str,
        kind: &str,
        decide: impl Fn(&str) -> Option<Reattachment>,
    ) -> Result<bool> {
        self.write(|transaction| {
            let waiting: Vec<(i64, String)> = transaction
                .prepare_cached(
                    "SELECT id, payload FROM pending_op
                     WHERE account_id = ?1 AND kind = ?2 AND in_flight = 0 AND failed = 0",
                )
                .storage()?
                .query_map(params![account_id, kind], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .storage()?
                .collect::<rusqlite::Result<_>>()
                .storage()?;
            let mut reattached = false;
            for (id, payload) in waiting {
                let Some(reattachment) = decide(&payload) else {
                    continue;
                };
                match reattachment.remaining_payload {
                    Some(remaining) => transaction.execute(
                        "UPDATE pending_op SET payload = ?2 WHERE id = ?1",
                        params![id, remaining],
                    ),
                    None => transaction.execute("DELETE FROM pending_op WHERE id = ?1", [id]),
                }
                .storage()?;
                reattach(transaction, &reattachment.locations)?;
                reattached = true;
            }
            Ok(reattached)
        })
    }

    pub fn settle_detached(
        &self,
        operation_id: i64,
        payload: &str,
        email_id: i64,
        moved_to: Option<i64>,
    ) -> Result<()> {
        self.write(|transaction| {
            transaction
                .execute(
                    "UPDATE pending_op SET payload = ?2 WHERE id = ?1",
                    params![operation_id, payload],
                )
                .storage()?;
            match moved_to {
                Some(mailbox_id) => reattach(
                    transaction,
                    &[MessageLocation {
                        email_id,
                        mailbox_id,
                        uid: None,
                    }],
                ),
                None => remove_orphans(transaction, &[email_id]),
            }
        })
    }

    pub fn abandon_detached(
        &self,
        operation_id: i64,
        error: &str,
        locations: &[MessageLocation],
    ) -> Result<()> {
        self.write(|transaction| {
            transaction
                .execute(
                    "UPDATE pending_op SET in_flight = 0, failed = 1, last_error = ?2 WHERE id = ?1",
                    params![operation_id, error],
                )
                .storage()?;
            reattach(transaction, locations)
        })
    }

    pub fn operation_payload(&self, operation_id: i64) -> Result<Option<String>> {
        self.read()
            .query_row(
                "SELECT payload FROM pending_op WHERE id = ?1",
                [operation_id],
                |row| row.get(0),
            )
            .optional()
            .storage()
    }

    pub fn save_operation_payload(&self, operation_id: i64, payload: &str) -> Result<()> {
        self.write(|transaction| {
            transaction
                .execute(
                    "UPDATE pending_op SET payload = ?2 WHERE id = ?1",
                    params![operation_id, payload],
                )
                .storage()?;
            Ok(())
        })
    }

    pub fn email_flags(&self, email_id: i64) -> Result<Option<Flags>> {
        self.read()
            .query_row(
                "SELECT is_seen, is_flagged, is_answered, is_draft FROM email WHERE id = ?1",
                [email_id],
                |row| {
                    Ok(Flags {
                        seen: row.get(0)?,
                        flagged: row.get(1)?,
                        answered: row.get(2)?,
                        draft: row.get(3)?,
                        deleted: false,
                    })
                },
            )
            .optional()
            .storage()
    }
}
