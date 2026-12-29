use mail_model::{Address, Error, MailboxRole};

use crate::tests::{Fixture, draft_with, queued_raw};

fn address(email: &str) -> Address {
    Address {
        name: None,
        email: email.into(),
    }
}

fn fixture() -> Fixture {
    Fixture::new(&[
        ("INBOX", MailboxRole::Inbox),
        ("Drafts", MailboxRole::Drafts),
    ])
}

fn queued_kinds(fixture: &Fixture) -> Vec<String> {
    fixture
        .engine
        .store
        .due_operations("alice", i64::MAX)
        .unwrap()
        .into_iter()
        .map(|operation| operation.kind)
        .collect()
}

#[test]
fn preparing_keeps_the_same_message_and_sends_nothing() {
    let fixture = fixture();
    let mut draft = draft_with(vec![]);
    draft.bcc = vec![address("hidden@example.org")];

    let send = fixture.engine.prepare_scheduled_send(draft, 7_000).unwrap();

    let content = fixture.engine.scheduled_send_content(&send.id).unwrap();
    assert!(!content.raw.contains("hidden@example.org"));
    assert!(content.draft_raw.contains("hidden@example.org"));
    assert!(
        content
            .envelope_recipients
            .contains(&"hidden@example.org".to_owned())
    );
    assert_eq!(
        fixture.engine.scheduled_send_content(&send.id).unwrap().raw,
        content.raw
    );
    assert_eq!(fixture.engine.scheduled_sends().unwrap(), vec![send]);
    assert!(queued_kinds(&fixture).is_empty());
}

#[test]
fn the_resumed_draft_stays_until_the_schedule_is_confirmed() {
    let fixture = fixture();
    let drafts = fixture.id(MailboxRole::Drafts);
    let (_, email_ids) = fixture.deliver(drafts, 4);
    let mut draft = draft_with(vec![]);
    draft.draft_email_id = Some(email_ids[0]);
    let send = fixture.engine.prepare_scheduled_send(draft, 7_000).unwrap();
    assert_eq!(fixture.threads(drafts).len(), 1);

    fixture.engine.confirm_scheduled_send(&send.id).unwrap();
    fixture.engine.confirm_scheduled_send(&send.id).unwrap();

    assert!(fixture.threads(drafts).is_empty());
    assert!(fixture.engine.scheduled_sends().unwrap()[0].confirmed);
}

#[test]
fn restoring_returns_the_message_to_drafts_with_its_bcc() {
    let fixture = fixture();
    let mut draft = draft_with(vec![]);
    draft.bcc = vec![address("hidden@example.org")];
    let send = fixture.engine.prepare_scheduled_send(draft, 7_000).unwrap();
    fixture.engine.confirm_scheduled_send(&send.id).unwrap();

    fixture.engine.restore_scheduled_send(&send.id).unwrap();

    assert!(queued_raw(&fixture, "append_draft").contains("hidden@example.org"));
    assert!(fixture.engine.scheduled_sends().unwrap().is_empty());
}

#[test]
fn a_sent_reply_marks_the_original_as_answered() {
    let fixture = fixture();
    let (_, email_ids) = fixture.deliver(fixture.id(MailboxRole::Inbox), 4);
    let mut draft = draft_with(vec![]);
    draft.in_reply_to_email_id = Some(email_ids[0]);
    let send = fixture.engine.prepare_scheduled_send(draft, 7_000).unwrap();
    fixture.engine.confirm_scheduled_send(&send.id).unwrap();
    assert!(queued_kinds(&fixture).is_empty());

    fixture.engine.complete_scheduled_send(&send.id).unwrap();

    assert_eq!(queued_kinds(&fixture), ["set_keywords"]);
    assert!(fixture.engine.scheduled_sends().unwrap().is_empty());
}

#[test]
fn scheduling_needs_a_drafts_mailbox_to_return_to() {
    let fixture = Fixture::new(&[("INBOX", MailboxRole::Inbox)]);
    assert!(matches!(
        fixture
            .engine
            .prepare_scheduled_send(draft_with(vec![]), 7_000),
        Err(Error::InvalidInput(_))
    ));
}

#[test]
fn moving_changes_only_the_time() {
    let fixture = fixture();
    let send = fixture
        .engine
        .prepare_scheduled_send(draft_with(vec![]), 7_000)
        .unwrap();
    let raw = fixture.engine.scheduled_send_content(&send.id).unwrap().raw;

    fixture.engine.move_scheduled_send(&send.id, 9_000).unwrap();

    assert_eq!(fixture.engine.scheduled_sends().unwrap()[0].due_at, 9_000);
    assert_eq!(
        fixture.engine.scheduled_send_content(&send.id).unwrap().raw,
        raw
    );
    assert!(fixture.engine.move_scheduled_send("gone", 9_000).is_err());
}
