use mail_model::{ScheduledSend, ScheduledSendContent};

use crate::test_support;

#[test]
fn a_damaged_envelope_is_an_error_instead_of_an_empty_recipient_list() {
    let (store, _directory) = test_support::store();
    store
        .insert_account(&test_support::account("alice"))
        .unwrap();
    let send = ScheduledSend {
        id: "job-1".into(),
        account_id: "alice".into(),
        subject: "Hello".into(),
        recipients: vec![],
        due_at: 7_000,
        confirmed: false,
    };
    let content = ScheduledSendContent {
        envelope_from: "alice@example.com".into(),
        envelope_recipients: vec!["hidden@example.org".into()],
        raw: "raw".into(),
        draft_raw: "draft".into(),
        reply_email_id: None,
        draft_email_id: None,
    };
    store.insert_scheduled_send(&send, &content).unwrap();
    assert_eq!(
        store
            .scheduled_send_content("job-1")
            .unwrap()
            .envelope_recipients,
        ["hidden@example.org"]
    );

    store
        .write(|transaction| {
            transaction
                .execute("UPDATE scheduled_send SET envelope_json = '[\"hid'", [])
                .unwrap();
            Ok(())
        })
        .unwrap();

    assert!(store.scheduled_send_content("job-1").is_err());
}
