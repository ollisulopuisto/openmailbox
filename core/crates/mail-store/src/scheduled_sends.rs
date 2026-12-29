use mail_model::{Error, Result, ScheduledSend, ScheduledSendContent};
use rusqlite::{OptionalExtension, Row, params, types::Type};

use crate::{StorageResult, Store, addresses_from_json, addresses_to_json};

const COLUMNS: &str = "id, account_id, subject, recipients_json, due_at, confirmed";

fn scheduled_send_from_row(row: &Row) -> rusqlite::Result<ScheduledSend> {
    Ok(ScheduledSend {
        id: row.get(0)?,
        account_id: row.get(1)?,
        subject: row.get(2)?,
        recipients: addresses_from_json(&row.get::<_, String>(3)?),
        due_at: row.get(4)?,
        confirmed: row.get(5)?,
    })
}

fn unknown() -> Error {
    Error::InvalidInput("no such scheduled message".into())
}

impl Store {
    pub fn insert_scheduled_send(
        &self,
        send: &ScheduledSend,
        content: &ScheduledSendContent,
    ) -> Result<()> {
        let envelope = serde_json::to_string(&content.envelope_recipients)
            .map_err(|error| Error::Storage(error.to_string()))?;
        self.write(|transaction| {
            transaction
                .execute(
                    "INSERT INTO scheduled_send (id, account_id, subject, recipients_json, due_at, confirmed,
                       envelope_from, envelope_json, raw, draft_raw, reply_email_id, draft_email_id)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                    params![
                        send.id,
                        send.account_id,
                        send.subject,
                        addresses_to_json(&send.recipients),
                        send.due_at,
                        send.confirmed,
                        content.envelope_from,
                        envelope,
                        content.raw,
                        content.draft_raw,
                        content.reply_email_id,
                        content.draft_email_id,
                    ],
                )
                .storage()?;
            Ok(())
        })
    }

    pub fn scheduled_sends(&self) -> Result<Vec<ScheduledSend>> {
        let connection = self.read();
        let mut statement = connection
            .prepare_cached(&format!(
                "SELECT {COLUMNS} FROM scheduled_send ORDER BY due_at, id"
            ))
            .storage()?;
        statement
            .query_map([], scheduled_send_from_row)
            .storage()?
            .collect::<rusqlite::Result<_>>()
            .storage()
    }

    pub fn scheduled_send(&self, id: &str) -> Result<ScheduledSend> {
        self.read()
            .query_row(
                &format!("SELECT {COLUMNS} FROM scheduled_send WHERE id = ?1"),
                [id],
                scheduled_send_from_row,
            )
            .optional()
            .storage()?
            .ok_or_else(unknown)
    }

    pub fn scheduled_send_content(&self, id: &str) -> Result<ScheduledSendContent> {
        self.read()
            .query_row(
                "SELECT envelope_from, envelope_json, raw, draft_raw, reply_email_id, draft_email_id
                 FROM scheduled_send WHERE id = ?1",
                [id],
                |row| {
                    Ok(ScheduledSendContent {
                        envelope_from: row.get(0)?,
                        envelope_recipients: serde_json::from_str(&row.get::<_, String>(1)?)
                            .map_err(|error| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    1,
                                    Type::Text,
                                    Box::new(error),
                                )
                            })?,
                        raw: row.get(2)?,
                        draft_raw: row.get(3)?,
                        reply_email_id: row.get(4)?,
                        draft_email_id: row.get(5)?,
                    })
                },
            )
            .optional()
            .storage()?
            .ok_or_else(unknown)
    }

    pub fn confirm_scheduled_send(&self, id: &str) -> Result<()> {
        self.write(|transaction| {
            transaction
                .execute(
                    "UPDATE scheduled_send SET confirmed = 1 WHERE id = ?1",
                    [id],
                )
                .storage()?;
            Ok(())
        })
    }

    pub fn move_scheduled_send(&self, id: &str, due_at: i64) -> Result<()> {
        self.write(|transaction| {
            let moved = transaction
                .execute(
                    "UPDATE scheduled_send SET due_at = ?2 WHERE id = ?1",
                    params![id, due_at],
                )
                .storage()?;
            (moved == 1).then_some(()).ok_or_else(unknown)
        })
    }

    pub fn delete_scheduled_send(&self, id: &str) -> Result<()> {
        self.write(|transaction| {
            transaction
                .execute("DELETE FROM scheduled_send WHERE id = ?1", [id])
                .storage()?;
            Ok(())
        })
    }
}

#[cfg(test)]
#[path = "../../../tests/mail_store/scheduled_sends.rs"]
mod tests;
