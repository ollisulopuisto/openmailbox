use mail_model::{
    Draft, Error, Keyword, MailboxRole, Result, ScheduledSend, ScheduledSendContent, now_millis,
};

use crate::Engine;
use crate::operations::{self, Operation};
use crate::worker::Command;

const MAX_SCHEDULED_BYTES: usize = 10 << 20;

impl Engine {
    pub fn prepare_scheduled_send(&self, draft: Draft, due_at: i64) -> Result<ScheduledSend> {
        if draft.to.is_empty() && draft.cc.is_empty() && draft.bcc.is_empty() {
            return Err(Error::InvalidInput("no recipient".into()));
        }
        self.require_drafts(&draft.account_id)?;
        let built = self.build(&draft, false)?;
        if built.raw.len() > MAX_SCHEDULED_BYTES {
            return Err(Error::InvalidInput(
                "message too large to schedule (10 MB)".into(),
            ));
        }
        let draft_raw = self.build(&draft, true)?.raw;
        let send = ScheduledSend {
            id: uuid::Uuid::new_v4().to_string(),
            account_id: draft.account_id,
            subject: draft.subject,
            recipients: [draft.to, draft.cc, draft.bcc].concat(),
            due_at,
            confirmed: false,
        };
        self.store.insert_scheduled_send(
            &send,
            &ScheduledSendContent {
                envelope_from: built.envelope_from,
                envelope_recipients: built.recipients,
                raw: built.raw,
                draft_raw,
                reply_email_id: draft.in_reply_to_email_id,
                draft_email_id: draft.draft_email_id,
            },
        )?;
        Ok(send)
    }

    pub fn scheduled_sends(&self) -> Result<Vec<ScheduledSend>> {
        self.store.scheduled_sends()
    }

    pub fn scheduled_send_content(&self, id: &str) -> Result<ScheduledSendContent> {
        self.store.scheduled_send_content(id)
    }

    pub fn confirm_scheduled_send(&self, id: &str) -> Result<()> {
        let send = self.store.scheduled_send(id)?;
        if send.confirmed {
            return Ok(());
        }
        let draft_email_id = self.store.scheduled_send_content(id)?.draft_email_id;
        self.store.confirm_scheduled_send(id)?;
        self.store.record_sent(&send.recipients, now_millis())?;
        self.drop_resumed_draft(&send.account_id, draft_email_id)
    }

    pub fn move_scheduled_send(&self, id: &str, due_at: i64) -> Result<()> {
        self.store.move_scheduled_send(id, due_at)
    }

    pub fn discard_scheduled_send(&self, id: &str) -> Result<()> {
        self.store.delete_scheduled_send(id)
    }

    pub fn restore_scheduled_send(&self, id: &str) -> Result<()> {
        let send = self.store.scheduled_send(id)?;
        let content = self.store.scheduled_send_content(id)?;
        self.require_drafts(&send.account_id)?;
        operations::enqueue(
            &self.store,
            &send.account_id,
            &Operation::AppendDraft {
                raw: content.draft_raw,
            },
        )?;
        self.store.delete_scheduled_send(id)?;
        if !send.confirmed {
            self.drop_resumed_draft(&send.account_id, content.draft_email_id)?;
        }
        self.dispatch(&send.account_id, Command::DrainOperations);
        Ok(())
    }

    pub fn complete_scheduled_send(&self, id: &str) -> Result<()> {
        let content = self.store.scheduled_send_content(id)?;
        self.store.delete_scheduled_send(id)?;
        if let Some(email_id) = content.reply_email_id
            && self.store.account_of_email(email_id).is_ok()
        {
            self.set_keywords(&[email_id], &[Keyword::Answered], &[])?;
        }
        Ok(())
    }

    fn drop_resumed_draft(&self, account_id: &str, draft_email_id: Option<i64>) -> Result<()> {
        match draft_email_id {
            Some(email_id) if self.store.account_of_email(email_id).is_ok() => {
                self.drop_draft(account_id, email_id)?;
                self.dispatch(account_id, Command::DrainOperations);
                Ok(())
            }
            _ => Ok(()),
        }
    }

    fn require_drafts(&self, account_id: &str) -> Result<()> {
        self.store
            .mailbox_by_role(account_id, MailboxRole::Drafts)?
            .map(|_| ())
            .ok_or_else(|| Error::InvalidInput("no drafts mailbox".into()))
    }
}

#[cfg(test)]
#[path = "../../../tests/mail_sync/scheduled_sends.rs"]
mod tests;
