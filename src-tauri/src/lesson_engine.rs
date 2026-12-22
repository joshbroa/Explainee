use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use base64::Engine;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::ai::{resolve_provider, AiProviderConfig, LlmMessage, LlmRequest};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{ConceptRecord, LessonRecord};

// ============================================================================
// INTERLEAVED LESSON ENGINE TYPES
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LessonStep {
    pub id: String,
    pub mode: String, // "learn" | "teach"
    pub concept_id: String,
    pub concept_index: usize, // 1-based
    pub short_label: String,
    pub full_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionItem {
    pub prompt: String,
    pub marks: i64,
    #[serde(default)]
    pub source_label: Option<String>,
    #[serde(default)]
    pub criteria: Vec<String>,
}

fn default_timer_stage() -> String {
    "S1".into()
}

fn default_timer_seconds_left() -> Option<i64> {
    Some(120)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConceptTeachProgress {
    pub question_index: usize,
    pub first_attempt_done: bool,
    pub first_attempt_marks: i64,
    pub total_marks: i64,
    pub cleared_criteria_indices: Vec<usize>,
    pub mastered: bool,
    #[serde(default = "default_timer_stage")]
    pub timer_stage: String, // "S1" | "S2" | "S3" | "INF"
    #[serde(default = "default_timer_seconds_left")]
    pub timer_seconds_left: Option<i64>,
}

impl Default for ConceptTeachProgress {
    fn default() -> Self {
        Self {
            question_index: 0,
            first_attempt_done: false,
            first_attempt_marks: 0,
            total_marks: 1,
            cleared_criteria_indices: vec![],
            mastered: false,
            timer_stage: default_timer_stage(),
            timer_seconds_left: default_timer_seconds_left(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionProgressState {
    pub concepts: HashMap<String, ConceptTeachProgress>,
    pub total_gems_earned: i64,
    pub total_xp_earned: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactedCriterion {
    pub index: usize,
    pub cleared: bool,
    pub obscured: bool,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingEvaluation {
    pub rating_id: String, // brilliant | great | best | excellent | good | book | inaccuracy | mistake | miss | blunder
    pub marks_awarded: i64,
    pub marks_total: i64,
    pub is_first_attempt: bool,
    #[serde(default)]
    pub is_post_mastery_followup: bool,
    pub concise: bool,
    pub rationale: String,
    pub criteria: Vec<RedactedCriterion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMessageDto {
    pub id: String,
    pub session_id: String,
    pub concept_id: Option<String>,
    pub channel: String,     // "student" | "mentor"
    pub sender_role: String, // "student" | "mentor" | "user" | "system"
    pub content: String,
    pub has_whiteboard: bool,
    pub whiteboard_preview_data_url: Option<String>,
    pub whiteboard_strokes_json: Option<String>,
    pub chess_rating: Option<String>,
    pub marks_awarded: Option<i64>,
    pub marks_total: Option<i64>,
    pub marks_label: Option<String>,
    pub source_label: Option<String>,
    pub evaluation: Option<RatingEvaluation>,
    pub gems_awarded: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTeachSnapshot {
    pub concept_id: String,
    pub concept_title: String,
    pub teaching_goal: String,
    pub marks_awarded: i64,
    pub marks_total: i64,
    pub first_attempt_done: bool,
    pub mastered: bool,
    pub timer_stage: String,
    pub timer_seconds_left: Option<i64>,
    pub criteria: Vec<RedactedCriterion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonSessionView {
    pub session_id: String,
    pub lesson: LessonRecord,
    pub concepts: Vec<ConceptRecord>,
    pub steps: Vec<LessonStep>,
    pub current_step_index: usize,
    pub status: String,
    pub messages: Vec<SessionMessageDto>,
    pub teach_snapshot: Option<ActiveTeachSnapshot>,
    pub total_gems_earned: i64,
    pub total_xp_earned: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitTeachingReplyInput {
    pub session_id: String,
    pub concept_id: String,
    pub user_text: String,
    pub whiteboard_png_base64: Option<String>,
    pub whiteboard_strokes_json: Option<String>,
    pub timer_gems_available: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMentorMessageInput {
    pub session_id: String,
    pub concept_id: String,
    pub user_text: String,
    pub whiteboard_png_base64: Option<String>,
    pub whiteboard_strokes_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConceptTimerInput {
    pub session_id: String,
    pub concept_id: String,
    pub timer_stage: String,
    pub timer_seconds_left: Option<i64>,
}

// ============================================================================
// LAGGED INTERLEAVED PLAN GENERATOR
// For N >= 2: Learn(C1) -> Learn(C2) -> Teach(C1) -> Learn(C3) -> Teach(C2) -> ... -> Learn(CN) -> Teach(CN-1) -> Teach(CN)
// For N == 1: Learn(C1) -> Teach(C1)
// ============================================================================

pub fn build_interleaved_plan(concepts: &[ConceptRecord]) -> Vec<LessonStep> {
    let n = concepts.len();
    if n == 0 {
        return vec![];
    }

    let make_step = |mode: &str, idx: usize| -> LessonStep {
        let c = &concepts[idx];
        let num = idx + 1;
        let short_label = if mode == "learn" {
            format!("C{num}")
        } else {
            format!("T{num}")
        };
        let full_label = if mode == "learn" {
            format!("Learn C{num}: {}", c.title)
        } else {
            format!("Teach C{num}: {}", c.title)
        };
        LessonStep {
            id: format!("{mode}-{num}-{}", c.id),
            mode: mode.to_string(),
            concept_id: c.id.clone(),
            concept_index: num,
            short_label,
            full_label,
        }
    };

    if n == 1 {
        return vec![make_step("learn", 0), make_step("teach", 0)];
    }

    let mut plan = Vec::with_capacity(n * 2);
    plan.push(make_step("learn", 0));
    for i in 1..n {
        plan.push(make_step("learn", i));
        plan.push(make_step("teach", i - 1));
    }
    plan.push(make_step("teach", n - 1));
    plan
}

fn parse_question_for_concept(concept: &ConceptRecord) -> QuestionItem {
    if let Ok(mut items) = serde_json::from_str::<Vec<QuestionItem>>(&concept.question_bank_json) {
        if let Some(first) = items.drain(..).next() {
            if !first.prompt.trim().is_empty() && !first.criteria.is_empty() {
                return first;
            }
        }
    }

    // Sensible fallback question if concept was manually created without a question bank
    QuestionItem {
        prompt: format!(
            "Explain '{}' in your own words as if teaching me from scratch. What is the key mechanism and what exact condition must hold?",
            concept.title
        ),
        marks: 3,
        source_label: Some("Concept Mastery Check".into()),
        criteria: vec![
            format!("Accurately defines the core mechanism of {}", concept.title),
            "Explains the causal relationship clearly without vague hand-waving".into(),
            "States the exact physical or logical condition required".into(),
        ],
    }
}

/// Strictly redacts every uncleared mark-scheme criterion so answers NEVER leak to the UI DOM.
pub fn build_redacted_criteria(
    criteria: &[String],
    cleared_indices: &HashSet<usize>,
) -> Vec<RedactedCriterion> {
    criteria
        .iter()
        .enumerate()
        .map(|(idx, real_text)| {
            if cleared_indices.contains(&idx) {
                RedactedCriterion {
                    index: idx,
                    cleared: true,
                    obscured: false,
                    text: real_text.clone(),
                }
            } else {
                RedactedCriterion {
                    index: idx,
                    cleared: false,
                    obscured: true,
                    text: format!(
                        "Unexplained criterion {} — explain independently to unlock",
                        idx + 1
                    ),
                }
            }
        })
        .collect()
}

/// Frames dry imperative exam worksheet prompts into varied, organic peer-student questions.
/// Already-conversational prompts (written naturally by the AI Lesson Builder or author) are returned untouched!
pub(crate) fn frame_as_student_question(raw: &str, concept_id: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "Could we walk through how this concept works together? I want to make sure I actually understand the reasoning behind it.".into();
    }

    let lower = trimmed.to_ascii_lowercase();
    // If the prompt already reads like a real person talking or asking a natural question, leave it completely untouched!
    let looks_conversational = trimmed.ends_with('?')
        && (lower.contains(" i ")
            || lower.starts_with("i ")
            || lower.starts_with("i'm ")
            || lower.starts_with("hey")
            || lower.starts_with("hi ")
            || lower.starts_with("wait")
            || lower.starts_with("so ")
            || lower.starts_with("can you")
            || lower.starts_with("could you")
            || lower.starts_with("would you")
            || lower.starts_with("why ")
            || lower.starts_with("how ")
            || lower.starts_with("what ")
            || lower.starts_with("if ")
            || lower.contains("help me")
            || lower.contains("walk me"));

    if looks_conversational {
        return trimmed.to_string();
    }

    // Deterministic variety hash based on concept_id + prompt so every question in a lesson has a distinct opening
    let hash: usize = concept_id
        .bytes()
        .chain(trimmed.bytes())
        .fold(0usize, |acc, b| acc.wrapping_mul(31).wrapping_add(b as usize));

    let variants = [
        format!("Hey, I've been trying to work through this one and keep second-guessing myself: {trimmed} How would you tackle it?"),
        format!("Could you talk me through how to approach this? {trimmed} I'm not totally sure which step comes first."),
        format!("I came across this question while revising and my attempt felt shaky: {trimmed} Mind showing me the cleanest way to reason through it?"),
        format!("Wait — looking at this scenario: {trimmed} Where should I start so I don't miss any key physics?"),
        format!("Quick sanity check on this one before I move on: {trimmed} Can you break down your reasoning for me?"),
        format!("This part tripped me up earlier: {trimmed} Could you explain how the pieces fit together here?"),
    ];

    variants[hash % variants.len()].clone()
}

fn normalize_rating_id(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "brilliant" => Some("brilliant"),
        "great" => Some("great"),
        "best" => Some("best"),
        "excellent" => Some("excellent"),
        "good" => Some("good"),
        "book" => Some("book"),
        "inaccuracy" => Some("inaccuracy"),
        "mistake" => Some("mistake"),
        "miss" => Some("miss"),
        "blunder" => Some("blunder"),
        _ => None,
    }
}

/// Official 10 Chess.com Game Review classifications mapped to Feynman marking & conciseness.
/// Time taken NEVER affects rating or marks.
/// Brilliant (!!) strictly requires full marks AND concise clarity.
/// Hard fairness guardrail: answers that earned real marks (> 0) are NEVER labelled Blunder (??).
pub fn compute_chess_rating(
    marks_awarded: i64,
    marks_total: i64,
    newly_cleared_count: usize,
    is_first_attempt: bool,
    concise: bool,
    word_count: usize,
    misconception_detected: bool,
) -> &'static str {
    let total = marks_total.max(1);
    let ratio = (marks_awarded as f64) / (total as f64);

    if misconception_detected {
        if is_first_attempt && marks_awarded > 0 {
            // Partial credit + misconception on remaining part -> Mistake (?) or Inaccuracy (?!), NEVER Blunder (??)
            return if ratio >= 0.5 { "mistake" } else { "mistake" };
        }
        return "blunder";
    }
    if word_count <= 2 && newly_cleared_count == 0 {
        return "miss";
    }

    if is_first_attempt {
        if marks_awarded >= total {
            if concise {
                "brilliant"
            } else {
                "best"
            }
        } else if ratio >= 0.75 {
            "excellent"
        } else if ratio >= 0.5 {
            "good"
        } else if marks_awarded > 0 {
            "inaccuracy"
        } else if word_count < 6 {
            "miss"
        } else {
            "mistake"
        }
    } else {
        // Follow-up progression replies (cannot earn additional marks, evaluate conceptual progress)
        if newly_cleared_count >= 2 {
            "great"
        } else if newly_cleared_count == 1 {
            "good"
        } else if word_count < 6 {
            "miss"
        } else {
            "inaccuracy"
        }
    }
}

/// Calibrates an LLM-suggested Chess rating with deterministic fairness guardrails so
/// partial-credit answers never receive an unfair Blunder (??) and full-mark concise answers
/// earn Brilliant (!!).
pub(crate) fn calibrate_chess_rating(
    llm_suggested: Option<&str>,
    marks_awarded: i64,
    marks_total: i64,
    newly_cleared_count: usize,
    is_first_attempt: bool,
    was_already_mastered: bool,
    concise: bool,
    word_count: usize,
    misconception_detected: bool,
) -> &'static str {
    let fallback = compute_chess_rating(
        marks_awarded,
        marks_total,
        newly_cleared_count,
        is_first_attempt,
        concise,
        word_count,
        misconception_detected,
    );

    let Some(suggested) = llm_suggested.and_then(normalize_rating_id) else {
        return fallback;
    };

    let total = marks_total.max(1);
    let ratio = (marks_awarded as f64) / (total as f64);

    if was_already_mastered {
        // Post-mastery conversational chat: trust fair LLM calibration, reserving blunder strictly for gross errors
        return if suggested == "blunder" && !misconception_detected {
            "inaccuracy"
        } else {
            suggested
        };
    }

    if is_first_attempt {
        if marks_awarded >= total {
            // Full marks -> must be Brilliant / Great / Best
            return match suggested {
                "brilliant" if concise => "brilliant",
                "great" => "great",
                "best" | "excellent" => "best",
                _ => if concise { "brilliant" } else { "best" },
            };
        }
        // Incomplete answer can NEVER be Brilliant / Great / Best
        let capped = match suggested {
            "brilliant" | "great" | "best" => {
                if ratio >= 0.75 {
                    "excellent"
                } else if ratio >= 0.5 {
                    "good"
                } else {
                    "inaccuracy"
                }
            }
            // Earned real marks (> 0) -> NEVER Blunder (??)!
            "blunder" if marks_awarded > 0 => "mistake",
            other => other,
        };
        return capped;
    }

    // Pre-mastery follow-up turn
    if newly_cleared_count > 0 && matches!(suggested, "blunder" | "miss") {
        return if newly_cleared_count >= 2 { "great" } else { "good" };
    }
    if suggested == "blunder" && !misconception_detected {
        return "mistake";
    }
    suggested
}

fn save_whiteboard_snapshot(
    db: &Database,
    session_id: &str,
    msg_id: &str,
    png_base64: &str,
) -> AppResult<(String, PathBuf)> {
    let cleaned = png_base64
        .split_once(',')
        .map(|(_, b64)| b64)
        .unwrap_or(png_base64)
        .trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .map_err(|e| AppError::Validation(format!("Invalid whiteboard PNG data: {e}")))?;

    let rel = format!("whiteboards/{session_id}_{msg_id}.png");
    let full = db.app_data_dir().join(&rel);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&full, bytes)?;
    Ok((rel, full))
}

fn ensure_teach_step_initialized(
    db: &Database,
    session_id: &str,
    concept: &ConceptRecord,
    state: &mut SessionProgressState,
) -> AppResult<()> {
    let q = parse_question_for_concept(concept);
    let total_marks = q.marks.max(q.criteria.len() as i64).max(1);

    state
        .concepts
        .entry(concept.id.clone())
        .or_insert_with(|| ConceptTeachProgress {
            question_index: 0,
            first_attempt_done: false,
            first_attempt_marks: 0,
            total_marks,
            cleared_criteria_indices: vec![],
            mastered: false,
            timer_stage: default_timer_stage(),
            timer_seconds_left: default_timer_seconds_left(),
        });

    let existing_student_msgs = db.count_session_messages_for_concept(session_id, &concept.id, "student")?;
    if existing_student_msgs == 0 {
        let meta = json!({
            "marksLabel": format!("{total_marks} marks"),
            "sourceLabel": q.source_label,
        });
        let framed_prompt = frame_as_student_question(&q.prompt, &concept.id);
        db.insert_session_message(
            session_id,
            Some(&concept.id),
            "student",
            "student",
            &framed_prompt,
            None,
            None,
            None,
            None,
            Some(total_marks),
            Some(&meta.to_string()),
            0,
        )?;
    }

    let existing_mentor_msgs = db.count_session_messages_for_concept(session_id, &concept.id, "mentor")?;
    if existing_mentor_msgs == 0 {
        let opening_mentor = format!(
            "Ready to teach '{}'? Focus on explaining the core mechanism clearly in your own words. Message or speak to me anytime if you'd like Socratic guidance.",
            concept.title
        );
        db.insert_session_message(
            session_id,
            Some(&concept.id),
            "mentor",
            "mentor",
            &opening_mentor,
            None,
            None,
            None,
            None,
            None,
            None,
            0,
        )?;
    }

    Ok(())
}

// ============================================================================
// PUBLIC ENGINE OPERATIONS
// ============================================================================

pub fn start_or_resume_lesson_session(
    db: &Database,
    lesson_id: &str,
    preferred_mode: Option<&str>,
) -> AppResult<LessonSessionView> {
    let _lesson = db.get_lesson_by_id(lesson_id)?;
    let concepts = db.list_concepts(lesson_id)?;
    if concepts.is_empty() {
        return Err(AppError::Validation(
            "This lesson has no concepts yet. Add concepts or run the AI Lesson Builder in Lesson Studio first.".into(),
        ));
    }

    let existing = db.find_active_lesson_session(lesson_id)?;
    let (session_id, mut current_step_index, steps, mut state, status) = match existing {
        Some((sid, idx, plan_json, state_json, status)) => {
            let plan: Vec<LessonStep> = serde_json::from_str(&plan_json)
                .ok()
                .filter(|v: &Vec<LessonStep>| !v.is_empty())
                .unwrap_or_else(|| build_interleaved_plan(&concepts));
            let state: SessionProgressState =
                serde_json::from_str(&state_json).unwrap_or_default();
            (sid, idx.min(plan.len().saturating_sub(1)), plan, state, status)
        }
        None => {
            let plan = build_interleaved_plan(&concepts);
            let start_idx = if preferred_mode == Some("teach") {
                plan.iter().position(|s| s.mode == "teach").unwrap_or(0)
            } else {
                0
            };
            let state = SessionProgressState::default();
            let sid = db.create_lesson_session(
                lesson_id,
                "lesson",
                start_idx,
                &serde_json::to_string(&plan)?,
                &serde_json::to_string(&state)?,
            )?;
            let _ = db.update_lesson(crate::models::UpdateLessonInput {
                id: lesson_id.to_string(),
                topic_id: None,
                title: None,
                description: None,
                estimated_minutes: None,
                status: Some("in_progress".into()),
            });
            (sid, start_idx, plan, state, "active".into())
        }
    };

    if let Some(mode) = preferred_mode {
        if let Some(found_idx) = steps.iter().position(|s| s.mode == mode) {
            if steps[current_step_index].mode != mode {
                current_step_index = found_idx;
            }
        }
    }

    if let Some(step) = steps.get(current_step_index) {
        if step.mode == "teach" {
            if let Some(concept) = concepts.iter().find(|c| c.id == step.concept_id) {
                ensure_teach_step_initialized(db, &session_id, concept, &mut state)?;
            }
        }
    }

    db.save_lesson_session_state(
        &session_id,
        current_step_index,
        &serde_json::to_string(&state)?,
        &status,
    )?;

    build_session_view(db, &session_id)
}

pub fn advance_lesson_step(
    db: &Database,
    session_id: &str,
    target_step_index: Option<usize>,
) -> AppResult<LessonSessionView> {
    let (lesson_id, current_idx, plan_json, state_json, mut status) =
        db.get_lesson_session_raw(session_id)?;
    let concepts = db.list_concepts(&lesson_id)?;
    let steps: Vec<LessonStep> = serde_json::from_str(&plan_json)
        .ok()
        .filter(|v: &Vec<LessonStep>| !v.is_empty())
        .unwrap_or_else(|| build_interleaved_plan(&concepts));
    let mut state: SessionProgressState = serde_json::from_str(&state_json).unwrap_or_default();

    let next_idx = match target_step_index {
        Some(i) => i.min(steps.len().saturating_sub(1)),
        None => {
            if current_idx + 1 >= steps.len() {
                status = "completed".into();
                let (awarded_xp, _) = db.award_xp_and_gems(60, 0)?;
                state.total_xp_earned += awarded_xp;
                let _ = db.record_daily_completion("lesson");
                let _ = db.update_lesson(crate::models::UpdateLessonInput {
                    id: lesson_id.clone(),
                    topic_id: None,
                    title: None,
                    description: None,
                    estimated_minutes: None,
                    status: Some("completed".into()),
                });
                current_idx
            } else {
                current_idx + 1
            }
        }
    };

    if status == "active" {
        if let Some(step) = steps.get(next_idx) {
            if step.mode == "teach" {
                if let Some(concept) = concepts.iter().find(|c| c.id == step.concept_id) {
                    ensure_teach_step_initialized(db, session_id, concept, &mut state)?;
                }
            }
        }
    }

    db.save_lesson_session_state(
        session_id,
        next_idx,
        &serde_json::to_string(&state)?,
        &status,
    )?;

    build_session_view(db, session_id)
}

/// Deterministic keyword/coverage evaluator fallback (used by Offline Demo Provider or if LLM JSON parsing fails)
pub(crate) fn heuristic_evaluate(
    user_text: &str,
    criteria: &[String],
    already_cleared: &HashSet<usize>,
    has_whiteboard: bool,
) -> (Vec<usize>, bool, bool, String, String) {
    let lower = user_text.to_ascii_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3)
        .collect();
    let word_count = user_text.split_whitespace().count();

    let mut newly_cleared = Vec::new();
    for (idx, criterion) in criteria.iter().enumerate() {
        if already_cleared.contains(&idx) {
            continue;
        }
        let crit_lower = criterion.to_ascii_lowercase();
        let crit_keywords: Vec<&str> = crit_lower
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| {
                w.len() >= 4
                    && !matches!(
                        *w,
                        "that" | "with" | "from" | "when" | "where" | "they" | "this" | "into"
                    )
            })
            .collect();

        let hits = crit_keywords
            .iter()
            .filter(|kw| words.iter().any(|w| w.contains(*kw) || kw.contains(*w)))
            .count();

        let threshold = if crit_keywords.len() <= 2 { 1 } else { 2 };
        let strong_long_explanation = word_count >= 18 && hits >= 1;
        if hits >= threshold || strong_long_explanation || (has_whiteboard && word_count >= 12 && idx == already_cleared.len()) {
            newly_cleared.push(idx);
        }
    }

    // Ensure a reasonably detailed explanation (or a whiteboard-only sketch) makes visible progress in Demo mode
    if newly_cleared.is_empty() && (word_count >= 10 || (has_whiteboard && word_count == 0)) {
        if let Some(next_unclaimed) = (0..criteria.len()).find(|i| !already_cleared.contains(i)) {
            newly_cleared.push(next_unclaimed);
        }
    }

    let concise = word_count >= 8 && word_count <= 55;
    let misconception = lower.contains("nothing happens") || lower.contains("completely random");

    let total_after = already_cleared.len() + newly_cleared.len();
    let remaining = criteria.len().saturating_sub(total_after);

    let student_reply = if remaining == 0 {
        "Oh! That clicks completely now — every piece of the mechanism connects cleanly. Ready for the next concept whenever you are!".into()
    } else if !newly_cleared.is_empty() {
        format!(
            "That part makes sense! I'm still missing {remaining} key {} though — could you explain more precisely what exact condition or physical relationship makes that happen?",
            if remaining == 1 { "piece" } else { "pieces" }
        )
    } else {
        "Wait — I'm still not sure I follow. Could you break down the exact mechanism step by step, or sketch it on the whiteboard?".into()
    };

    let rationale = if remaining == 0 {
        if concise {
            "All mark-scheme criteria explained clearly and concisely with zero unnecessary filler.".into()
        } else {
            "All mark-scheme criteria explained accurately.".into()
        }
    } else {
        format!(
            "{} remaining {} stay hidden below until you explain them independently.",
            remaining,
            if remaining == 1 { "criterion" } else { "criteria" }
        )
    };

    (newly_cleared, concise, misconception, rationale, student_reply)
}

pub async fn submit_teaching_reply(
    db: &Database,
    input: SubmitTeachingReplyInput,
) -> AppResult<LessonSessionView> {
    let trimmed = input.user_text.trim();
    let has_whiteboard_input = input
        .whiteboard_png_base64
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    if trimmed.is_empty() && !has_whiteboard_input {
        return Err(AppError::Validation(
            "Reply cannot be empty — type an explanation or draw on the whiteboard.".into(),
        ));
    }

    let (lesson_id, current_idx, plan_json, state_json, status) =
        db.get_lesson_session_raw(&input.session_id)?;
    let concepts = db.list_concepts(&lesson_id)?;
    let concept = concepts
        .iter()
        .find(|c| c.id == input.concept_id)
        .ok_or_else(|| AppError::Validation("Concept not found in lesson".into()))?;

    let mut state: SessionProgressState = serde_json::from_str(&state_json).unwrap_or_default();
    let q = parse_question_for_concept(concept);
    let total_marks = q.marks.max(q.criteria.len() as i64).max(1);

    let progress = state
        .concepts
        .entry(concept.id.clone())
        .or_insert_with(|| ConceptTeachProgress {
            question_index: 0,
            first_attempt_done: false,
            first_attempt_marks: 0,
            total_marks,
            cleared_criteria_indices: vec![],
            mastered: false,
            timer_stage: default_timer_stage(),
            timer_seconds_left: default_timer_seconds_left(),
        });

    let is_first_attempt = !progress.first_attempt_done;
    let was_already_mastered = progress.mastered;
    let already_cleared: HashSet<usize> = progress.cleared_criteria_indices.iter().copied().collect();

    // Optional automatic whiteboard snapshot
    let user_msg_id = Uuid::new_v4().to_string();
    let mut whiteboard_rel: Option<String> = None;
    let mut image_paths = Vec::new();
    if let Some(ref b64) = input.whiteboard_png_base64 {
        if !b64.trim().is_empty() {
            let (rel, full) = save_whiteboard_snapshot(db, &input.session_id, &user_msg_id, b64)?;
            whiteboard_rel = Some(rel);
            image_paths.push(full);
        }
    }
    let whiteboard_strokes_json = if whiteboard_rel.is_some() {
        input.whiteboard_strokes_json.clone()
    } else {
        None
    };

    // Evaluate with configured active LLM provider (never silently hide real provider failures!)
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();

    let prior_student_msgs = db.list_session_messages(&input.session_id, Some(&concept.id))?;
    let recent_history: String = prior_student_msgs
        .iter()
        .filter(|m| m.channel == "student")
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|m| {
            let role = if m.sender_role == "user" { "LEARNER" } else { "STUDENT" };
            if m.content.trim().is_empty() && m.has_whiteboard {
                format!("{role}: [Submitted whiteboard drawing]")
            } else {
                format!(
                    "{role}: {}{}",
                    m.content,
                    if m.has_whiteboard { " [with whiteboard drawing]" } else { "" }
                )
            }
        })
        .collect::<Vec<_>>()
        .join("\n");

    let (newly_cleared, concise, misconception, llm_suggested_rating, rationale, mut student_reply) =
        if provider_id == "mock_demo" {
            let (idxs, concise_val, misc, rat, mut reply) =
                heuristic_evaluate(trimmed, &q.criteria, &already_cleared, whiteboard_rel.is_some());
            if whiteboard_rel.is_some()
                && (trimmed.is_empty()
                    || trimmed.to_ascii_lowercase().contains("whiteboard")
                    || trimmed.to_ascii_lowercase().contains("board")
                    || trimmed.to_ascii_lowercase().contains("draw"))
            {
                reply = "I can see your whiteboard sketch! In Offline Demo mode I can't run multimodal vision on handwritten drawings — switch to Claude Code CLI, Codex, or a vision-enabled BYOK/Local provider in Settings so I can read your diagram directly, or describe what you drew here.".into();
            }
            (idxs, concise_val, misc, None::<String>, rat, reply)
        } else {
            let provider = resolve_provider(&provider_id, &cfg);
            let eval_schema = json!({
                "type": "object",
                "properties": {
                    "newlyClearedIndices": { "type": "array", "items": { "type": "integer" } },
                    "concise": { "type": "boolean" },
                    "misconception": { "type": "boolean" },
                    "suggestedRating": {
                        "type": "string",
                        "enum": ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"]
                    },
                    "rationale": { "type": "string" },
                    "studentFollowUp": { "type": "string" }
                },
                "required": ["newlyClearedIndices", "concise", "misconception", "suggestedRating", "rationale", "studentFollowUp"]
            });

            let criteria_list = q
                .criteria
                .iter()
                .enumerate()
                .map(|(i, c)| {
                    format!(
                        "[{}] {} (already_cleared={})",
                        i,
                        c,
                        already_cleared.contains(&i)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");

            let (student_name, student_persona) =
                crate::gamification::student_persona_prompt(&bootstrap.profile.active_student_agent_id);
            let (mentor_name, mentor_persona) =
                crate::gamification::mentor_persona_prompt(&bootstrap.profile.active_mentor_agent_id);

            let sys = format!(
                "You are Explainee's dual-agent evaluator ({mentor_name} as fair, thoughtful Teaching Mentor grader + {student_name} as peer Student responder). \
ACTIVE MENTOR PERSONA: {mentor_persona}\n\
ACTIVE STUDENT PERSONA: {student_persona}\n\
Engage directly, naturally, and conversationally with what the learner actually wrote AND drew on the whiteboard! \
If a whiteboard image file is attached, ALWAYS inspect it first via Read and credit every valid step/calculation/diagram shown on it. \
\
FAIR, NON-PEDANTIC RATING CALIBRATION (`suggestedRating`):\n\
- `brilliant`: Full marks + crisp, clear, insightful explanation.\n\
- `great` / `best`: Full marks, accurate and complete.\n\
- `excellent`: Strong explanation earning most marks (75%+) with minor polish needed.\n\
- `good`: Solid partial credit (50%+) OR a good conversational answer with only a small phrasing/terminology slip (e.g., saying 'height = -9.99 m' when clearly meaning signed displacement — DO NOT be pedantic!).\n\
- `book`: Accurate standard textbook/formula recall.\n\
- `inaccuracy`: Partial understanding with a noticeable gap or minor slip.\n\
- `mistake`: Earned some marks or valid reasoning, but contains a significant conceptual error on another part (e.g. got 2/4 velocity marks right, confused momentum vs KE for elasticity).\n\
- `miss`: Too brief/vague and missed key marks without showing a clear misconception.\n\
- `blunder`: STRICTLY RESERVED for 0-mark completely wrong / nonsensical / fundamentally backwards answers with zero redeeming marks. NEVER rate a partial-credit answer or minor wording slip as `blunder`!\n\
\
END-OF-CONCEPT WRAP-UP RULE (CRITICAL):\n\
- If ALL mark-scheme criteria are cleared after this turn (i.e. already_cleared union newlyClearedIndices covers every criterion), `studentFollowUp` MUST warmly thank the learner in 1-2 short sentences, say it completely clicks now, and let them know you're ready for the next step. DO NOT ask any new questions, bonus quizzes, or multi-part follow-ups!\n\
- If criteria are STILL missing, ask ONLY ONE focused, friendly follow-up question in {student_name}'s voice (never pile on 2-3 separate questions in one message!).\n\
- If `ALREADY_MASTERED` is true (optional post-mastery chat), respond warmly and concisely without interrogating the learner with new quiz questions, and grade only what they actually addressed.\n\
\
CRITICAL SPOILER RULE: In BOTH `rationale` and `studentFollowUp`, NEVER reveal or quote ANY uncleared mark-scheme criterion or exact answer formula!\n\
Concept Student context: {}\nConcept Mentor context: {}",
                concept.student_prompt_context, concept.mentor_prompt_context
            );

            let learner_reply_for_prompt = if trimmed.is_empty() && whiteboard_rel.is_some() {
                "(No typed text — learner submitted a handwritten/drawn answer directly on the attached whiteboard image. Inspect the attached PNG carefully via Read and grade their whiteboard work against the mark scheme.)"
            } else {
                trimmed
            };

            let prompt = format!(
                "CONCEPT: {}\nQUESTION ({} marks): {}\nALREADY_MASTERED: {}\nMARK SCHEME:\n{}\n\nRECENT CONVERSATION:\n{}\n\nLATEST LEARNER REPLY:\n{}\nWHITEBOARD_ATTACHED: {}",
                concept.title,
                total_marks,
                q.prompt,
                was_already_mastered,
                criteria_list,
                recent_history,
                learner_reply_for_prompt,
                whiteboard_rel.is_some()
            );

            let resp = provider
                .complete(LlmRequest {
                    system_prompt: sys,
                    messages: vec![LlmMessage {
                        role: "user".into(),
                        content: prompt,
                        image_paths,
                    }],
                    json_schema: Some(eval_schema),
                    session_id: None,
                    mcp_config_json: None,
                    max_tokens: Some(1024),
                })
                .await?;

            if let Some(parsed) = resp.parsed_json {
                let idxs: Vec<usize> = parsed["newlyClearedIndices"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_u64().map(|n| n as usize))
                            .filter(|i| *i < q.criteria.len() && !already_cleared.contains(i))
                            .collect()
                    })
                    .unwrap_or_default();
                let concise = parsed["concise"].as_bool().unwrap_or(false);
                let misconception = parsed["misconception"].as_bool().unwrap_or(false);
                let suggested = parsed["suggestedRating"]
                    .as_str()
                    .map(|s| s.to_string());
                let rationale = parsed["rationale"]
                    .as_str()
                    .unwrap_or("Evaluated against mark scheme.")
                    .to_string();
                let follow_up = parsed["studentFollowUp"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Can you walk me through the next link in your reasoning?")
                    .to_string();
                (idxs, concise, misconception, suggested, rationale, follow_up)
            } else {
                // Provider returned plain conversational text instead of strict JSON — preserve its real reply!
                let (idxs, concise_val, misc, rat, _) = heuristic_evaluate(
                    trimmed,
                    &q.criteria,
                    &already_cleared,
                    whiteboard_rel.is_some(),
                );
                let real_reply = if resp.text.trim().is_empty() {
                    "Could you clarify how that connects to the physical condition?".into()
                } else {
                    resp.text.trim().to_string()
                };
                (idxs, concise_val, misc, None, rat, real_reply)
            }
        };

    // Update cleared criteria set
    let mut cleared_set = already_cleared.clone();
    for idx in &newly_cleared {
        cleared_set.insert(*idx);
    }
    let mut sorted_cleared: Vec<usize> = cleared_set.iter().copied().collect();
    sorted_cleared.sort_unstable();
    progress.cleared_criteria_indices = sorted_cleared;

    // ENFORCE ONE-SHOT MARKING RULE: marks awarded ONLY on the user's first response
    let marks_awarded_this_question = if is_first_attempt {
        let awarded = (cleared_set.len() as i64).min(total_marks);
        progress.first_attempt_done = true;
        progress.first_attempt_marks = awarded;
        awarded
    } else {
        progress.first_attempt_marks
    };

    let just_mastered = !was_already_mastered && cleared_set.len() >= q.criteria.len();
    if cleared_set.len() >= q.criteria.len() {
        progress.mastered = true;
    }

    // Prevent endless questioning on the turn a concept becomes mastered
    if just_mastered && student_reply.contains('?') {
        student_reply = format!(
            "Oh, that completely clicks now! Thanks for walking me through '{}' — I'm ready for the next step whenever you are.",
            concept.title
        );
    }

    let word_count = trimmed.split_whitespace().count();
    let rating_id = calibrate_chess_rating(
        llm_suggested_rating.as_deref(),
        marks_awarded_this_question,
        total_marks,
        newly_cleared.len(),
        is_first_attempt,
        was_already_mastered,
        concise,
        word_count,
        misconception,
    );

    // Build STRICTLY SPOILER-REDACTED criteria list for the evaluation popover
    let redacted_criteria = build_redacted_criteria(&q.criteria, &cleared_set);

    let full_rationale = if !is_first_attempt && !was_already_mastered && progress.first_attempt_marks < total_marks {
        format!(
            "{} (Marks stay locked at {}/{} from your first attempt; follow-ups unlock progression.)",
            rationale, progress.first_attempt_marks, total_marks
        )
    } else {
        rationale
    };

    let evaluation = RatingEvaluation {
        rating_id: rating_id.to_string(),
        marks_awarded: marks_awarded_this_question,
        marks_total: total_marks,
        is_first_attempt,
        is_post_mastery_followup: was_already_mastered,
        concise: concise && marks_awarded_this_question >= total_marks && is_first_attempt,
        rationale: full_rationale,
        criteria: redacted_criteria,
    };

    // Stepped Fixed-Gem reward ONLY on the first scored attempt, scaled strictly by marks earned!
    // 0 marks earned (e.g. refusing to answer / "Nah") -> strictly 0 gems.
    // Partial marks -> proportional integer multiplier (e.g. 2/4 marks on +30 stage -> +15 gems).
    let mark_ratio = if total_marks > 0 && marks_awarded_this_question > 0 {
        (marks_awarded_this_question as f64 / total_marks as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let base_gems = if is_first_attempt && marks_awarded_this_question > 0 {
        let stage_gems = input.timer_gems_available.max(0) as f64;
        (stage_gems * mark_ratio).round() as i64
    } else {
        0
    };
    let base_xp = if just_mastered {
        25
    } else if !newly_cleared.is_empty() {
        10
    } else if is_first_attempt && marks_awarded_this_question > 0 {
        5
    } else {
        0
    };

    let (xp_awarded, gems_awarded) = if base_gems > 0 || base_xp > 0 {
        let (final_xp, final_gems) = db.award_xp_and_gems(base_xp, base_gems)?;
        state.total_gems_earned += final_gems;
        state.total_xp_earned += final_xp;
        (final_xp, final_gems)
    } else {
        (0, 0)
    };
    let _ = xp_awarded;

    // Automatically record FSRS spaced-repetition memory state on the first scored attempt
    if is_first_attempt {
        let fsrs_rating = crate::consolidation::map_performance_to_fsrs_rating(
            marks_awarded_this_question,
            total_marks,
            rating_id,
        );
        let _ = crate::consolidation::record_concept_review(db, &concept.id, fsrs_rating);
    }

    // Persist user message + evaluation + whiteboard strokes
    db.insert_session_message_with_id(
        &user_msg_id,
        &input.session_id,
        Some(&concept.id),
        "student",
        "user",
        trimmed,
        whiteboard_rel.as_deref(),
        whiteboard_strokes_json.as_deref(),
        Some(rating_id),
        if was_already_mastered { None } else { Some(marks_awarded_this_question) },
        if was_already_mastered { None } else { Some(total_marks) },
        Some(&serde_json::to_string(&evaluation)?),
        gems_awarded,
    )?;

    // Persist Student follow-up message
    db.insert_session_message(
        &input.session_id,
        Some(&concept.id),
        "student",
        "student",
        &student_reply,
        None,
        None,
        None,
        None,
        None,
        None,
        0,
    )?;

    db.save_lesson_session_state(
        &input.session_id,
        current_idx,
        &serde_json::to_string(&state)?,
        &status,
    )?;

    let _ = plan_json; // preserved in DB
    build_session_view(db, &input.session_id)
}

pub async fn send_mentor_message(
    db: &Database,
    input: SendMentorMessageInput,
) -> AppResult<LessonSessionView> {
    let trimmed = input.user_text.trim();
    let has_whiteboard_input = input
        .whiteboard_png_base64
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    if trimmed.is_empty() && !has_whiteboard_input {
        return Err(AppError::Validation(
            "Message cannot be empty — type a question or share your whiteboard.".into(),
        ));
    }

    let (lesson_id, _idx, _plan_json, state_json, _status) =
        db.get_lesson_session_raw(&input.session_id)?;
    let concepts = db.list_concepts(&lesson_id)?;
    let concept = concepts
        .iter()
        .find(|c| c.id == input.concept_id)
        .ok_or_else(|| AppError::Validation("Concept not found".into()))?;
    let state: SessionProgressState = serde_json::from_str(&state_json).unwrap_or_default();
    let q = parse_question_for_concept(concept);
    let cleared_count = state
        .concepts
        .get(&concept.id)
        .map(|p| p.cleared_criteria_indices.len())
        .unwrap_or(0);
    let remaining = q.criteria.len().saturating_sub(cleared_count);

    let msg_id = Uuid::new_v4().to_string();
    let mut wb_rel = None;
    let mut image_paths = Vec::new();
    if let Some(ref b64) = input.whiteboard_png_base64 {
        if !b64.trim().is_empty() {
            let (rel, full) = save_whiteboard_snapshot(db, &input.session_id, &msg_id, b64)?;
            wb_rel = Some(rel);
            image_paths.push(full);
        }
    }

    let wb_strokes = if wb_rel.is_some() {
        input.whiteboard_strokes_json.as_deref()
    } else {
        None
    };

    db.insert_session_message_with_id(
        &msg_id,
        &input.session_id,
        Some(&concept.id),
        "mentor",
        "user",
        trimmed,
        wb_rel.as_deref(),
        wb_strokes,
        None,
        None,
        None,
        None,
        0,
    )?;

    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();

    let all_concept_msgs = db.list_session_messages(&input.session_id, Some(&concept.id))?;
    let mentor_history: String = all_concept_msgs
        .iter()
        .filter(|m| m.channel == "mentor")
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|m| {
            let role = if m.sender_role == "user" { "LEARNER" } else { "COACH VERA" };
            if m.content.trim().is_empty() && m.has_whiteboard {
                format!("{role}: [Shared whiteboard drawing]")
            } else {
                format!(
                    "{role}: {}{}",
                    m.content,
                    if m.has_whiteboard { " [with whiteboard drawing]" } else { "" }
                )
            }
        })
        .collect::<Vec<_>>()
        .join("\n");

    let cleared_set: HashSet<usize> = state
        .concepts
        .get(&concept.id)
        .map(|p| p.cleared_criteria_indices.iter().copied().collect())
        .unwrap_or_default();

    let hidden_criteria_for_mentor: String = q
        .criteria
        .iter()
        .enumerate()
        .filter(|(i, _)| !cleared_set.contains(i))
        .map(|(i, c)| format!("- Point {} (HIDDEN — DO NOT REVEAL OR QUOTE): {}", i + 1, c))
        .collect::<Vec<_>>()
        .join("\n");

    let mentor_reply = if provider_id == "mock_demo" {
        if wb_rel.is_some() && trimmed.is_empty() {
            format!(
                "I can see the whiteboard sketch you shared for '{}'! Now try turning what you drew into one crisp causal statement for the student — what exact condition links those pieces together? ({} point{} left.)",
                concept.title, remaining, if remaining == 1 { "" } else { "s" }
            )
        } else if remaining == 0 {
            "You've already covered every core point for this concept! Feel free to advance to the next step whenever you're ready.".into()
        } else {
            let turn_count = all_concept_msgs
                .iter()
                .filter(|m| m.channel == "mentor" && m.sender_role == "user")
                .count();
            let hints = [
                format!(
                    "Start by naming the exact physical quantities interacting in '{}' and what changes first when the setup shifts. ({} point{} left to uncover.)",
                    concept.title, remaining, if remaining == 1 { "" } else { "s" }
                ),
                format!(
                    "Think about the exact condition needed — what relationship between the quantities separates the strongest outcome from cancellation or no effect? Try phrasing that link concisely."
                ),
                format!(
                    "Compare a limiting case: if you adjust one key parameter in '{}', what measurable outcome changes and why? Answering that directly to the student should unlock the remaining checkpoint.",
                    concept.title
                ),
            ];
            hints[turn_count % hints.len()].clone()
        }
    } else {
        let (mentor_name, mentor_persona) =
            crate::gamification::mentor_persona_prompt(&bootstrap.profile.active_mentor_agent_id);
        let provider = resolve_provider(&provider_id, &cfg);
        let sys = format!(
            "{mentor_persona} \
You are having a real Socratic dialogue with the learner as {mentor_name}. \
Respond directly to what the learner just asked — NEVER repeat yourself and NEVER brush them off with 'look it up in your data booklet'. \
HELPFUL SCAFFOLDING RULE: If the learner asks for a forgotten formula or relationship (e.g., gravitational potential energy, kinetic energy, SUVAT), \
explicitly name the relevant physical quantities/variables and their meanings or units (for example: mass m, gravitational field strength g, and height change Δh), \
and guide them on how to combine those variables themselves — while still letting the learner assemble the final formula and work out the answer on their own. \
ANTI-SPOILER GUARDRAIL: You are given the hidden remaining mark-scheme points below strictly so you know what direction to nudge the learner toward. \
NEVER quote the hidden mark-scheme lines or give the final solved numerical/exam answer directly. Keep replies concise and encouraging (2–4 sentences). \
If a whiteboard image is attached, inspect it via Read and comment specifically on their sketch. \
Concept Mentor context: {}",
            concept.mentor_prompt_context
        );
        let learner_msg_for_prompt = if trimmed.is_empty() && wb_rel.is_some() {
            "(No typed text — learner shared their current whiteboard drawing directly with you. Inspect the attached PNG carefully via Read and give concise, spoiler-free Socratic feedback on what they drew.)"
        } else {
            trimmed
        };
        let prompt = format!(
            "CONCEPT: {}\nSPOILER-FREE GOAL: {}\nREMAINING UNEXPLAINED POINTS ({}):\n{}\n\nRECENT MENTOR CHAT:\n{}\n\nLATEST LEARNER MESSAGE: {}\nWHITEBOARD_ATTACHED: {}",
            concept.title,
            concept.teaching_goal,
            remaining,
            hidden_criteria_for_mentor,
            mentor_history,
            learner_msg_for_prompt,
            wb_rel.is_some()
        );

        let resp = provider
            .complete(LlmRequest {
                system_prompt: sys,
                messages: vec![LlmMessage {
                    role: "user".into(),
                    content: prompt,
                    image_paths,
                }],
                json_schema: None,
                session_id: None,
                mcp_config_json: None,
                max_tokens: Some(360),
            })
            .await?;

        if resp.text.trim().is_empty() {
            return Err(AppError::State(format!(
                "{provider_id} returned an empty response for Coach Vera."
            )));
        }
        resp.text.trim().to_string()
    };

    db.insert_session_message(
        &input.session_id,
        Some(&concept.id),
        "mentor",
        "mentor",
        &mentor_reply,
        None,
        None,
        None,
        None,
        None,
        None,
        0,
    )?;

    build_session_view(db, &input.session_id)
}

/// Persists the active stepped gem timer for a concept so navigating away to another
/// step/screen and returning can NEVER reset the gem timer back to S1.
pub fn sync_concept_timer(db: &Database, input: SyncConceptTimerInput) -> AppResult<()> {
    let (_lesson_id, current_idx, _plan_json, state_json, status) =
        db.get_lesson_session_raw(&input.session_id)?;
    let mut state: SessionProgressState = serde_json::from_str(&state_json).unwrap_or_default();

    let safe_stage = match input.timer_stage.as_str() {
        "S1" | "S2" | "S3" | "INF" => input.timer_stage,
        _ => "S1".into(),
    };
    let safe_secs = if safe_stage == "INF" {
        None
    } else {
        input.timer_seconds_left.map(|s| s.clamp(0, 600))
    };

    if let Some(prog) = state.concepts.get_mut(&input.concept_id) {
        if !prog.first_attempt_done {
            prog.timer_stage = safe_stage;
            prog.timer_seconds_left = safe_secs;
            db.save_lesson_session_state(
                &input.session_id,
                current_idx,
                &serde_json::to_string(&state)?,
                &status,
            )?;
        }
    }
    Ok(())
}

/// Cancels any active/in-progress session(s) for a lesson, removing its messages & progress.
/// If the lesson was previously completed in an earlier session, it stays marked `completed`!
pub fn cancel_lesson_session(db: &Database, lesson_id: &str) -> AppResult<LessonRecord> {
    let _lesson = db.get_lesson_by_id(lesson_id)?;
    let concepts = db.list_concepts(lesson_id)?;
    let had_completed_before = db.has_completed_session_for_lesson(lesson_id)?;
    let next_status = if had_completed_before {
        "completed"
    } else if concepts.is_empty() {
        "draft"
    } else {
        "ready"
    };
    db.cancel_active_sessions_for_lesson(lesson_id, next_status)?;
    db.get_lesson_by_id(lesson_id)
}

pub fn build_session_view(db: &Database, session_id: &str) -> AppResult<LessonSessionView> {
    let (lesson_id, current_step_index, plan_json, state_json, status) =
        db.get_lesson_session_raw(session_id)?;
    let lesson = db.get_lesson_by_id(&lesson_id)?;
    let concepts = db.list_concepts(&lesson_id)?;
    let steps: Vec<LessonStep> = serde_json::from_str(&plan_json)
        .ok()
        .filter(|v: &Vec<LessonStep>| !v.is_empty())
        .unwrap_or_else(|| build_interleaved_plan(&concepts));
    let state: SessionProgressState = serde_json::from_str(&state_json).unwrap_or_default();

    let safe_idx = current_step_index.min(steps.len().saturating_sub(1));
    let active_step = steps.get(safe_idx);

    let teach_snapshot = active_step.and_then(|step| {
        if step.mode != "teach" {
            return None;
        }
        let concept = concepts.iter().find(|c| c.id == step.concept_id)?;
        let q = parse_question_for_concept(concept);
        let total_marks = q.marks.max(q.criteria.len() as i64).max(1);
        let prog = state.concepts.get(&concept.id);
        let cleared: HashSet<usize> = prog
            .map(|p| p.cleared_criteria_indices.iter().copied().collect())
            .unwrap_or_default();
        Some(ActiveTeachSnapshot {
            concept_id: concept.id.clone(),
            concept_title: concept.title.clone(),
            teaching_goal: if concept.teaching_goal.trim().is_empty() {
                format!(
                    "Explain the core mechanism behind '{}' concisely in your own words.",
                    concept.title
                )
            } else {
                concept.teaching_goal.clone()
            },
            marks_awarded: prog.map(|p| p.first_attempt_marks).unwrap_or(0),
            marks_total: total_marks,
            first_attempt_done: prog.map(|p| p.first_attempt_done).unwrap_or(false),
            mastered: prog.map(|p| p.mastered).unwrap_or(false),
            timer_stage: prog
                .map(|p| p.timer_stage.clone())
                .unwrap_or_else(default_timer_stage),
            timer_seconds_left: prog
                .map(|p| p.timer_seconds_left)
                .unwrap_or_else(default_timer_seconds_left),
            criteria: build_redacted_criteria(&q.criteria, &cleared),
        })
    });

    let messages = db.list_session_messages(
        session_id,
        active_step.map(|s| s.concept_id.as_str()),
    )?;

    Ok(LessonSessionView {
        session_id: session_id.to_string(),
        lesson,
        concepts,
        steps,
        current_step_index: safe_idx,
        status,
        messages,
        teach_snapshot,
        total_gems_earned: state.total_gems_earned,
        total_xp_earned: state.total_xp_earned,
    })
}

// ============================================================================
// DATABASE HELPERS FOR LESSON SESSIONS
// ============================================================================

impl Database {
    pub fn find_active_lesson_session(
        &self,
        lesson_id: &str,
    ) -> AppResult<Option<(String, usize, String, String, String)>> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT id, current_step_index, step_plan_json, state_json, status
             FROM lesson_sessions
             WHERE lesson_id = ?1 AND status = 'active'
             ORDER BY updated_at DESC
             LIMIT 1",
            params![lesson_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?.max(0) as usize,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )
        .optional()
        .map_err(AppError::from)
    }

    pub fn get_lesson_session_raw(
        &self,
        session_id: &str,
    ) -> AppResult<(String, usize, String, String, String)> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT lesson_id, current_step_index, step_plan_json, state_json, status
             FROM lesson_sessions WHERE id = ?1",
            params![session_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?.max(0) as usize,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Validation(format!("Lesson session '{session_id}' not found")))
    }

    pub fn create_lesson_session(
        &self,
        lesson_id: &str,
        session_kind: &str,
        step_index: usize,
        step_plan_json: &str,
        state_json: &str,
    ) -> AppResult<String> {
        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO lesson_sessions (
                id, lesson_id, session_kind, current_step_index, step_plan_json,
                state_json, status, started_at, updated_at, completed_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7, ?7, NULL)",
            params![
                id,
                lesson_id,
                session_kind,
                step_index as i64,
                step_plan_json,
                state_json,
                now
            ],
        )?;
        Ok(id)
    }

    pub fn save_lesson_session_state(
        &self,
        session_id: &str,
        step_index: usize,
        state_json: &str,
        status: &str,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let completed_at = if status == "completed" {
            Some(now.clone())
        } else {
            None
        };
        conn.execute(
            "UPDATE lesson_sessions
             SET current_step_index = ?1, state_json = ?2, status = ?3, updated_at = ?4, completed_at = COALESCE(?5, completed_at)
             WHERE id = ?6",
            params![step_index as i64, state_json, status, now, completed_at, session_id],
        )?;
        Ok(())
    }

    pub fn has_completed_session_for_lesson(&self, lesson_id: &str) -> AppResult<bool> {
        let conn = self.lock_conn()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM lesson_sessions WHERE lesson_id = ?1 AND status = 'completed'",
            params![lesson_id],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn cancel_active_sessions_for_lesson(
        &self,
        lesson_id: &str,
        next_lesson_status: &str,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "DELETE FROM lesson_sessions WHERE lesson_id = ?1 AND status = 'active'",
            params![lesson_id],
        )?;
        conn.execute(
            "UPDATE lessons SET status = ?1, updated_at = ?2 WHERE id = ?3",
            params![next_lesson_status, Utc::now().to_rfc3339(), lesson_id],
        )?;
        Ok(())
    }

    pub fn count_session_messages_for_concept(
        &self,
        session_id: &str,
        concept_id: &str,
        channel: &str,
    ) -> AppResult<i64> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT COUNT(*) FROM session_messages
             WHERE session_id = ?1 AND concept_id = ?2 AND channel = ?3",
            params![session_id, concept_id, channel],
            |r| r.get(0),
        )
        .map_err(AppError::from)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_session_message(
        &self,
        session_id: &str,
        concept_id: Option<&str>,
        channel: &str,
        sender_role: &str,
        content: &str,
        whiteboard_snapshot_path: Option<&str>,
        whiteboard_strokes_json: Option<&str>,
        chess_rating: Option<&str>,
        marks_awarded: Option<i64>,
        marks_total: Option<i64>,
        evaluation_json: Option<&str>,
        gems_awarded: i64,
    ) -> AppResult<String> {
        let id = Uuid::new_v4().to_string();
        self.insert_session_message_with_id(
            &id,
            session_id,
            concept_id,
            channel,
            sender_role,
            content,
            whiteboard_snapshot_path,
            whiteboard_strokes_json,
            chess_rating,
            marks_awarded,
            marks_total,
            evaluation_json,
            gems_awarded,
        )?;
        Ok(id)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_session_message_with_id(
        &self,
        id: &str,
        session_id: &str,
        concept_id: Option<&str>,
        channel: &str,
        sender_role: &str,
        content: &str,
        whiteboard_snapshot_path: Option<&str>,
        whiteboard_strokes_json: Option<&str>,
        chess_rating: Option<&str>,
        marks_awarded: Option<i64>,
        marks_total: Option<i64>,
        evaluation_json: Option<&str>,
        gems_awarded: i64,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO session_messages (
                id, session_id, concept_id, channel, sender_role, content,
                whiteboard_snapshot_path, whiteboard_strokes_json, chess_rating, marks_awarded, marks_total,
                evaluation_json, gems_awarded, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                id,
                session_id,
                concept_id,
                channel,
                sender_role,
                content,
                whiteboard_snapshot_path,
                whiteboard_strokes_json,
                chess_rating,
                marks_awarded,
                marks_total,
                evaluation_json,
                gems_awarded,
                now
            ],
        )?;
        Ok(())
    }

    pub fn list_session_messages(
        &self,
        session_id: &str,
        concept_id: Option<&str>,
    ) -> AppResult<Vec<SessionMessageDto>> {
        let conn = self.lock_conn()?;
        let app_data_dir = self.app_data_dir().to_path_buf();
        let mut results = Vec::new();
        let sql = if concept_id.is_some() {
            "SELECT id, session_id, concept_id, channel, sender_role, content,
                    whiteboard_snapshot_path, whiteboard_strokes_json, chess_rating, marks_awarded, marks_total,
                    evaluation_json, gems_awarded, created_at
             FROM session_messages
             WHERE session_id = ?1 AND concept_id = ?2
             ORDER BY created_at ASC, rowid ASC"
        } else {
            "SELECT id, session_id, concept_id, channel, sender_role, content,
                    whiteboard_snapshot_path, whiteboard_strokes_json, chess_rating, marks_awarded, marks_total,
                    evaluation_json, gems_awarded, created_at
             FROM session_messages
             WHERE session_id = ?1
             ORDER BY created_at ASC, rowid ASC"
        };

        let mut stmt = conn.prepare(sql)?;
        let map_row = |r: &rusqlite::Row<'_>| {
            let wb: Option<String> = r.get(6)?;
            let wb_strokes: Option<String> = r.get(7)?;
            let eval_raw: Option<String> = r.get(11)?;
            let mut evaluation: Option<RatingEvaluation> = None;
            let mut marks_label: Option<String> = None;
            let mut source_label: Option<String> = None;

            if let Some(raw) = eval_raw {
                if let Ok(ev) = serde_json::from_str::<RatingEvaluation>(&raw) {
                    evaluation = Some(ev);
                } else if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    marks_label = v["marksLabel"].as_str().map(|s| s.to_string());
                    source_label = v["sourceLabel"].as_str().map(|s| s.to_string());
                }
            }

            let whiteboard_preview_data_url = wb.as_deref().and_then(|rel| {
                let full = app_data_dir.join(rel);
                std::fs::read(full).ok().map(|bytes| {
                    format!(
                        "data:image/png;base64,{}",
                        base64::engine::general_purpose::STANDARD.encode(bytes)
                    )
                })
            });

            Ok(SessionMessageDto {
                id: r.get(0)?,
                session_id: r.get(1)?,
                concept_id: r.get(2)?,
                channel: r.get(3)?,
                sender_role: r.get(4)?,
                content: r.get(5)?,
                has_whiteboard: wb.is_some(),
                whiteboard_preview_data_url,
                whiteboard_strokes_json: wb_strokes,
                chess_rating: r.get(8)?,
                marks_awarded: r.get(9)?,
                marks_total: r.get(10)?,
                marks_label,
                source_label,
                evaluation,
                gems_awarded: r.get(12)?,
                created_at: r.get(13)?,
            })
        };

        if let Some(cid) = concept_id {
            for row in stmt.query_map(params![session_id, cid], map_row)? {
                results.push(row?);
            }
        } else {
            for row in stmt.query_map(params![session_id], map_row)? {
                results.push(row?);
            }
        }
        Ok(results)
    }

    pub fn award_xp_and_gems(&self, xp_delta: i64, gems_delta: i64) -> AppResult<(i64, i64)> {
        let conn = self.lock_conn()?;
        let (final_xp, final_gems, _milestones) =
            crate::gamification::apply_xp_and_gems_with_boost(&conn, xp_delta, gems_delta, true)?;
        Ok((final_xp, final_gems))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CreateConceptInput, CreateCourseInput, CreateLessonInput};

    fn make_dummy_concepts(n: usize) -> Vec<ConceptRecord> {
        (1..=n)
            .map(|i| ConceptRecord {
                id: format!("c{i}"),
                lesson_id: "l1".into(),
                title: format!("Concept {i}"),
                sort_order: i as i64,
                teaching_goal: String::new(),
                slide_deck_json: "[]".into(),
                student_prompt_context: String::new(),
                mentor_prompt_context: String::new(),
                question_bank_json: "[]".into(),
                created_at: String::new(),
                updated_at: String::new(),
            })
            .collect()
    }

    #[test]
    fn interleaved_plan_enforces_exact_one_concept_lag() {
        let p1: Vec<String> = build_interleaved_plan(&make_dummy_concepts(1))
            .into_iter()
            .map(|s| s.short_label)
            .collect();
        assert_eq!(p1, vec!["C1", "T1"]);

        let p2: Vec<String> = build_interleaved_plan(&make_dummy_concepts(2))
            .into_iter()
            .map(|s| s.short_label)
            .collect();
        assert_eq!(p2, vec!["C1", "C2", "T1", "T2"]);

        let p3: Vec<String> = build_interleaved_plan(&make_dummy_concepts(3))
            .into_iter()
            .map(|s| s.short_label)
            .collect();
        assert_eq!(p3, vec!["C1", "C2", "T1", "C3", "T2", "T3"]);

        let p4: Vec<String> = build_interleaved_plan(&make_dummy_concepts(4))
            .into_iter()
            .map(|s| s.short_label)
            .collect();
        assert_eq!(p4, vec!["C1", "C2", "T1", "C3", "T2", "C4", "T3", "T4"]);
    }

    #[test]
    fn conciseness_and_chess_rating_rubric_never_inflates_incomplete_answers() {
        // Full marks + concise -> Brilliant
        assert_eq!(
            compute_chess_rating(4, 4, 4, true, true, 24, false),
            "brilliant"
        );
        // Full marks + verbose -> Best (not Brilliant)
        assert_eq!(
            compute_chess_rating(4, 4, 4, true, false, 110, false),
            "best"
        );
        // Partial marks (1/4) even if concise -> Inaccuracy (NEVER Brilliant!)
        assert_eq!(
            compute_chess_rating(1, 4, 1, true, true, 14, false),
            "inaccuracy"
        );
        // Fundamental misconception with 0 marks -> Blunder
        assert_eq!(
            compute_chess_rating(0, 4, 0, true, true, 12, true),
            "blunder"
        );
        // Partial credit (2/4 marks) + misconception on other part -> Mistake, NEVER Blunder!
        assert_eq!(
            calibrate_chess_rating(Some("blunder"), 2, 4, 2, true, false, false, 20, true),
            "mistake"
        );
        // Raw exam prompt gets framed conversationally with varied openings per concept
        let framed_a = frame_as_student_question("Calculate the maximum height.", "concept-a");
        let framed_b = frame_as_student_question("Calculate the maximum height.", "concept-b");
        assert!(framed_a.contains("Calculate the maximum height."));
        assert_ne!(framed_a, framed_b);
        // Already-conversational student prompt is left untouched
        let organic = "Wait, why does momentum stay conserved even when the trolleys stick together?";
        assert_eq!(frame_as_student_question(organic, "concept-c"), organic);
    }

    #[tokio::test]
    async fn one_shot_marking_spoiler_redaction_and_mentor_chat_work_end_to_end() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: None,
                title: "Interference".into(),
                description: None,
                estimated_minutes: Some(15),
            })
            .unwrap();
        let secret_formula = "Path difference equals (n + 1/2) lambda for destructive cancellation";
        let concept = db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Destructive Interference".into(),
                teaching_goal: Some("Explain why silent spots form between two coherent speakers.".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: Some(
                    json!([{
                        "prompt": "Why do silent spots form between two coherent speakers?",
                        "marks": 2,
                        "sourceLabel": "Past Paper 2024 Q3b",
                        "criteria": [
                            "Waves arrive out of phase at the quiet point",
                            secret_formula
                        ]
                    }])
                    .to_string(),
                ),
            })
            .unwrap();

        // Start directly in teach step
        let session = start_or_resume_lesson_session(&db, &lesson.id, Some("teach")).unwrap();
        let snap = session.teach_snapshot.as_ref().unwrap();
        assert_eq!(snap.criteria.len(), 2);
        // Secret formula MUST NOT appear in redacted criteria before earned
        assert!(snap.criteria.iter().all(|c| c.obscured && !c.text.contains("(n + 1/2)")));

        // First attempt: partial answer (1/2 marks)
        let after_first = submit_teaching_reply(
            &db,
            SubmitTeachingReplyInput {
                session_id: session.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "The waves arrive out of phase at the quiet point.".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
                timer_gems_available: 30,
            },
        )
        .await
        .unwrap();

        let snap1 = after_first.teach_snapshot.as_ref().unwrap();
        assert!(snap1.first_attempt_done);
        assert_eq!(snap1.marks_awarded, 1);
        assert!(snap1.criteria[0].cleared && !snap1.criteria[0].obscured);
        assert!(!snap1.criteria[1].cleared && snap1.criteria[1].obscured);
        assert!(!snap1.criteria[1].text.contains("(n + 1/2)"));

        // Follow-up attempt clears criterion 2, but marks MUST stay locked at 1/2 (one-shot marking!)
        let after_second = submit_teaching_reply(
            &db,
            SubmitTeachingReplyInput {
                session_id: session.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "Their path difference equals (n + 1/2) lambda for destructive cancellation.".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
                timer_gems_available: 15,
            },
        )
        .await
        .unwrap();

        let snap2 = after_second.teach_snapshot.as_ref().unwrap();
        assert_eq!(snap2.marks_awarded, 1); // Locked from first attempt!
        assert!(snap2.mastered);
        assert!(snap2.criteria[1].cleared && !snap2.criteria[1].obscured);

        // Mentor direct chat works cleanly
        let after_mentor = send_mentor_message(
            &db,
            SendMentorMessageInput {
                session_id: session.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "Can you double-check my phrasing?".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
            },
        )
        .await
        .unwrap();
        assert!(after_mentor.messages.iter().any(|m| m.channel == "mentor" && m.sender_role == "user"));

        // Cancelling an in-progress lesson clears active sessions and restores status to ready
        let cancelled = cancel_lesson_session(&db, &lesson.id).unwrap();
        assert_eq!(cancelled.status, "ready");
        assert!(db.find_active_lesson_session(&lesson.id).unwrap().is_none());

        // 0 marks earned ("Nah") MUST earn 0 gems, and synced timer MUST persist across step switches
        let s2 = start_or_resume_lesson_session(&db, &lesson.id, Some("teach")).unwrap();
        sync_concept_timer(
            &db,
            SyncConceptTimerInput {
                session_id: s2.session_id.clone(),
                concept_id: concept.id.clone(),
                timer_stage: "S2".into(),
                timer_seconds_left: Some(42),
            },
        )
        .unwrap();
        let resumed = start_or_resume_lesson_session(&db, &lesson.id, Some("teach")).unwrap();
        assert_eq!(resumed.teach_snapshot.as_ref().unwrap().timer_stage, "S2");
        assert_eq!(resumed.teach_snapshot.as_ref().unwrap().timer_seconds_left, Some(42));

        let refused = submit_teaching_reply(
            &db,
            SubmitTeachingReplyInput {
                session_id: s2.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "Nah".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
                timer_gems_available: 30,
            },
        )
        .await
        .unwrap();
        let nah_msg = refused
            .messages
            .iter()
            .rev()
            .find(|m| m.channel == "student" && m.sender_role == "user")
            .unwrap();
        assert_eq!(nah_msg.marks_awarded, Some(0));
        assert_eq!(nah_msg.gems_awarded, 0);

        // Complete the lesson, then restart and cancel -> MUST remain 'completed'!
        let done = advance_lesson_step(&db, &s2.session_id, Some(s2.steps.len() - 1)).unwrap();
        let completed_view = advance_lesson_step(&db, &done.session_id, None).unwrap();
        assert_eq!(completed_view.lesson.status, "completed");

        let restarted = start_or_resume_lesson_session(&db, &lesson.id, Some("learn")).unwrap();
        assert_eq!(restarted.lesson.status, "in_progress");
        let after_cancel = cancel_lesson_session(&db, &lesson.id).unwrap();
        assert_eq!(after_cancel.status, "completed");

        // Whiteboard-only submission with empty user_text MUST succeed!
        let s3 = start_or_resume_lesson_session(&db, &lesson.id, Some("teach")).unwrap();
        let tiny_png_b64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let wb_only = submit_teaching_reply(
            &db,
            SubmitTeachingReplyInput {
                session_id: s3.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "   ".into(),
                whiteboard_png_base64: Some(tiny_png_b64.into()),
                whiteboard_strokes_json: Some("[]".into()),
                timer_gems_available: 30,
            },
        )
        .await
        .unwrap();
        let wb_msg = wb_only
            .messages
            .iter()
            .rev()
            .find(|m| m.channel == "student" && m.sender_role == "user")
            .unwrap();
        assert!(wb_msg.has_whiteboard);
        assert_eq!(wb_msg.content, "");

        // Whiteboard-only mentor message with empty user_text MUST succeed!
        let wb_mentor = send_mentor_message(
            &db,
            SendMentorMessageInput {
                session_id: s3.session_id.clone(),
                concept_id: concept.id.clone(),
                user_text: "".into(),
                whiteboard_png_base64: Some(tiny_png_b64.into()),
                whiteboard_strokes_json: Some("[]".into()),
            },
        )
        .await
        .unwrap();
        let wb_mentor_msg = wb_mentor
            .messages
            .iter()
            .rev()
            .find(|m| m.channel == "mentor" && m.sender_role == "user")
            .unwrap();
        assert!(wb_mentor_msg.has_whiteboard);
        assert_eq!(wb_mentor_msg.content, "");
    }
}
