use std::sync::Arc;

use crate::ai::lesson_builder::{run_autonomous_lesson_builder, GenerateLessonInput};
use crate::ai::mcp_server::EmbeddedMcpManager;
use crate::archive::{export_course_bytes, import_archive_bytes};
use crate::consolidation::{
    advance_consolidation_item, get_consolidation_queue, send_consolidation_mentor_message,
    start_consolidation_session, submit_consolidation_answer, SendConsolidationMentorMessageInput,
    StartConsolidationInput, SubmitConsolidationAnswerInput,
};
use crate::db::Database;
use crate::lesson_engine::{
    advance_lesson_step, send_mentor_message, start_or_resume_lesson_session,
    submit_teaching_reply, SendMentorMessageInput, SubmitTeachingReplyInput,
};
use crate::models::{
    AddContextAssetBytesInput, AvatarConfig, CreateCourseInput, CreateTopicInput,
};

/// End-to-end lifecycle test exercising Milestones 1–7 in a single realistic user flow:
/// Course -> Topic -> Context Vault -> Autonomous Lesson Builder -> .explainee Archive Export/Import
/// -> Interleaved Learn/Teach Engine -> Daily Streak + Daily Chest -> Boost Activation
/// -> FSRS Consolidation Sprint with Mentor Chat -> Gem Shop + Avatar Customization -> Profile Telemetry.
#[tokio::test]
async fn full_explainee_lifecycle_e2e() {
    let db = Arc::new(Database::open_in_memory().expect("in-memory DB opens"));
    let mcp = EmbeddedMcpManager::new(Arc::clone(&db));

    // 1. Create Course + Topic + upload Past Exam Paper into Context Vault
    let course = db
        .create_course(CreateCourseInput {
            title: "A-Level Physics".into(),
            description: Some("Mechanics, Waves & Quantum Physics".into()),
            accent_color: Some("#2563EB".into()),
        })
        .unwrap();

    let topic = db
        .create_topic(CreateTopicInput {
            course_id: course.id.clone(),
            title: "Waves & Optics".into(),
            description: Some("Superposition and interference".into()),
        })
        .unwrap();

    let _asset = db
        .add_context_asset_bytes(AddContextAssetBytesInput {
            course_id: course.id.clone(),
            lesson_id: None,
            filename: "AQA_Past_Paper_2023.md".into(),
            bytes: b"# AQA Past Paper 2023\nQ1 (3 marks): Explain destructive interference in terms of path difference and phase difference.\n"
                .to_vec(),
            asset_kind: Some("past_paper".into()),
        })
        .unwrap();

    // 2. Run Autonomous Lesson Builder (mock demo provider)
    let generated = run_autonomous_lesson_builder(
        &db,
        &mcp,
        GenerateLessonInput {
            course_id: course.id.clone(),
            topic_id: Some(topic.id.clone()),
            lesson_id: None,
            lesson_title: "Wave Interference".into(),
            custom_prompt: "Focus on path difference and coherent sources".into(),
            exam_calibration: Some("A-Level Physics (AQA)".into()),
            concept_count: Some(2),
            selected_asset_ids: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(generated.concepts.len(), 2);
    assert!(generated.context_assets_used >= 1);

    // 3. Export Course as .explainee ZIP and import into a second clean Database
    let archive_bytes = export_course_bytes(&db, &course.id).unwrap();
    let db2 = Database::open_in_memory().unwrap();
    let imported = import_archive_bytes(&db2, &archive_bytes, None).unwrap();
    assert_eq!(imported.lessons_imported, 1);
    assert_eq!(imported.concepts_imported, 2);
    assert_eq!(imported.assets_imported, 1);

    // 4. Run the Interleaved Learn -> Teach Lesson Engine (2 concepts -> Learn C1, Learn C2, Teach C1, Teach C2)
    let mut session = start_or_resume_lesson_session(&db, &generated.lesson.id, None).unwrap();
    assert_eq!(session.steps.len(), 4);
    assert_eq!(session.steps[0].short_label, "C1");
    assert_eq!(session.steps[1].short_label, "C2");
    assert_eq!(session.steps[2].short_label, "T1");
    assert_eq!(session.steps[3].short_label, "T2");

    // Advance through Learn C1 -> Learn C2 -> Teach C1
    session = advance_lesson_step(&db, &session.session_id, None).unwrap();
    session = advance_lesson_step(&db, &session.session_id, None).unwrap();
    assert_eq!(session.steps[session.current_step_index].mode, "teach");

    let c1_id = session.steps[session.current_step_index].concept_id.clone();

    // Ask Coach Vera directly during Teach C1
    let after_mentor = send_mentor_message(
        &db,
        SendMentorMessageInput {
            session_id: session.session_id.clone(),
            concept_id: c1_id.clone(),
            user_text: "What quantities relate to this mechanism?".into(),
            whiteboard_png_base64: None,
            whiteboard_strokes_json: None,
        },
    )
    .await
    .unwrap();
    assert!(after_mentor.messages.iter().any(|m| m.channel == "mentor" && m.sender_role == "mentor"));

    // Submit explanation for Teach C1 (records FSRS + awards gems)
    session = submit_teaching_reply(
        &db,
        SubmitTeachingReplyInput {
            session_id: session.session_id.clone(),
            concept_id: c1_id,
            user_text: "Coherent waves meet with a path difference of an odd number of half wavelengths so they arrive in antiphase and cancel completely.".into(),
            whiteboard_png_base64: None,
            whiteboard_strokes_json: None,
            timer_gems_available: 30,
        },
    )
    .await
    .unwrap();
    assert!(session.total_gems_earned > 0);

    // Advance to Teach C2, answer, and complete the lesson!
    session = advance_lesson_step(&db, &session.session_id, None).unwrap();
    let c2_id = session.steps[session.current_step_index].concept_id.clone();
    session = submit_teaching_reply(
        &db,
        SubmitTeachingReplyInput {
            session_id: session.session_id.clone(),
            concept_id: c2_id,
            user_text: "The phase relationship between the two coherent sources directly determines the resulting amplitude across the interference pattern.".into(),
            whiteboard_png_base64: None,
            whiteboard_strokes_json: None,
            timer_gems_available: 30,
        },
    )
    .await
    .unwrap();
    session = advance_lesson_step(&db, &session.session_id, None).unwrap();
    assert_eq!(session.status, "completed");

    // 5. Verify Daily Streak incremented to 1 & Daily Chest was granted!
    let boot = db.get_bootstrap_state().unwrap();
    assert_eq!(boot.profile.streak_count, 1);

    let g = db.get_gamification_state().unwrap();
    assert!(
        g.pending_chests
            .iter()
            .any(|c| c.chest_source == "daily_streak"),
        "Completing a lesson on a new day must grant a Daily Chest"
    );

    // Open the Daily Chest
    let chest_id = g.pending_chests[0].id.clone();
    let reward = db.open_chest(&chest_id).unwrap();
    assert!(!reward.headline.is_empty());

    // 6. Verify FSRS Consolidation Queue populated & run full Consolidation Sprint with Coach Vera
    let queue = get_consolidation_queue(&db).unwrap();
    assert!(queue.total_tracked >= 2);

    let sprint = start_consolidation_session(
        &db,
        StartConsolidationInput {
            concept_ids: None,
            max_items: Some(1),
            include_upcoming_if_none_due: Some(true),
        },
    )
    .await
    .unwrap();
    assert_eq!(sprint.total_items, 1);

    let _sprint_mentor = send_consolidation_mentor_message(
        &db,
        SendConsolidationMentorMessageInput {
            session_id: sprint.session_id.clone(),
            user_text: "Give me a quick Socratic nudge!".into(),
            whiteboard_png_base64: None,
            whiteboard_strokes_json: None,
        },
    )
    .await
    .unwrap();

    let sprint_graded = submit_consolidation_answer(
        &db,
        SubmitConsolidationAnswerInput {
            session_id: sprint.session_id.clone(),
            user_text: "The waves superimpose cleanly because their displacements sum vectorially under a constant phase relationship.".into(),
            whiteboard_png_base64: None,
            whiteboard_strokes_json: None,
            timer_gems_available: 30,
        },
    )
    .await
    .unwrap();
    assert!(sprint_graded.active_item.unwrap().fsrs_outcome.is_some());

    let sprint_done = advance_consolidation_item(&db, &sprint.session_id).unwrap();
    assert_eq!(sprint_done.status, "completed");

    // 7. Buy & equip Quacksworth in Gem Shop, customize 2D Vector Avatar & check Profile Stats
    let _ = db.award_xp_and_gems(0, 200).unwrap();
    let after_shop = db.purchase_shop_item("quacksworth").unwrap();
    assert_eq!(after_shop.profile.active_student_agent_id, "quacksworth");

    let mut av = AvatarConfig::default();
    av.hair_style = "curtain".into();
    av.hat = "beanie".into();
    let after_av = db.update_avatar_config(av).unwrap();
    assert_eq!(after_av.profile.avatar_config.hair_style, "curtain");
    assert_eq!(after_av.profile.avatar_config.hat, "beanie");

    let stats = db.get_profile_stats().unwrap();
    assert!(stats.total_explanations_graded >= 3);
    assert_eq!(stats.total_lessons_completed, 1);
    assert_eq!(stats.total_consolidations_completed, 1);
    assert_eq!(stats.calendar_days.len(), 70);
}
