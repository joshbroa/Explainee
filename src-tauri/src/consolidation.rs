use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use fsrs::{current_retrievability, MemoryState, FSRS, FSRS5_DEFAULT_DECAY};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::ai::{resolve_provider, AiProviderConfig, LlmMessage, LlmRequest};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::lesson_engine::{
    build_redacted_criteria, calibrate_chess_rating, frame_as_student_question, heuristic_evaluate,
    QuestionItem, RatingEvaluation, RedactedCriterion,
};

// ============================================================================
// FSRS & CONSOLIDATION DOMAIN TYPES
// ============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FsrsRating {
    Again = 1,
    Hard = 2,
    Good = 3,
    Easy = 4,
}

impl FsrsRating {
    pub fn label(self) -> &'static str {
        match self {
            FsrsRating::Again => "Again",
            FsrsRating::Hard => "Hard",
            FsrsRating::Good => "Good",
            FsrsRating::Easy => "Easy",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsrsOutcome {
    pub rating: String, // "Again" | "Hard" | "Good" | "Easy"
    pub next_interval_days: f64,
    pub next_interval_label: String,
    pub next_due_at: String,
    pub stability: f64,
    pub difficulty: f64,
    pub retrievability_pct: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationQueueItem {
    pub concept_id: String,
    pub concept_title: String,
    pub lesson_id: String,
    pub lesson_title: String,
    pub course_id: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub is_due: bool,
    pub due_label: String,
    pub due_at: String,
    pub retrievability_pct: i64,
    pub stability_days: f64,
    pub difficulty: f64,
    pub reps: i64,
    pub lapses: i64,
    pub state: String,
    pub last_reviewed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationQueueGroup {
    pub group_key: String,
    pub label: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub due_count: usize,
    pub items: Vec<ConsolidationQueueItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationItemState {
    pub concept_id: String,
    pub concept_title: String,
    pub course_id: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub lesson_id: String,
    pub lesson_title: String,
    pub teaching_goal: String,
    pub question_prompt: String,
    pub marks: i64,
    pub source_label: String,
    pub criteria: Vec<String>,
    pub cleared_indices: Vec<usize>,
    pub first_attempt_done: bool,
    pub first_attempt_marks: i64,
    pub mastered: bool,
    pub timer_stage: String,
    pub timer_seconds_left: Option<i64>,
    pub fsrs_outcome: Option<FsrsOutcome>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationItemView {
    pub concept_id: String,
    pub concept_title: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub lesson_title: String,
    pub teaching_goal: String,
    pub marks_awarded: i64,
    pub marks_total: i64,
    pub source_label: String,
    pub first_attempt_done: bool,
    pub mastered: bool,
    pub timer_stage: String,
    pub timer_seconds_left: Option<i64>,
    pub criteria: Vec<RedactedCriterion>,
    pub fsrs_outcome: Option<FsrsOutcome>,
}

fn default_channel() -> String {
    "student".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationMessage {
    pub id: String,
    pub item_index: usize,
    pub concept_id: String,
    #[serde(default = "default_channel")]
    pub channel: String,     // "student" | "mentor"
    pub sender_role: String, // "student" | "mentor" | "user"
    pub content: String,
    pub has_whiteboard: bool,
    #[serde(default)]
    pub whiteboard_snapshot_path: Option<String>,
    #[serde(default)]
    pub whiteboard_preview_data_url: Option<String>,
    #[serde(default)]
    pub whiteboard_strokes_json: Option<String>,
    pub chess_rating: Option<String>,
    pub marks_awarded: Option<i64>,
    pub marks_total: Option<i64>,
    pub marks_label: Option<String>,
    pub source_label: Option<String>,
    pub evaluation: Option<RatingEvaluation>,
    pub fsrs_outcome: Option<FsrsOutcome>,
    pub gems_awarded: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationSessionView {
    pub session_id: String,
    pub status: String, // "active" | "completed" | "cancelled"
    pub current_item_index: usize,
    pub total_items: usize,
    pub items: Vec<ConsolidationItemView>,
    pub active_item: Option<ConsolidationItemView>,
    pub messages: Vec<ConsolidationMessage>,
    pub total_gems_earned: i64,
    pub total_xp_earned: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationQueueView {
    pub due_count: usize,
    pub total_tracked: usize,
    pub potential_sprint_gems: i64,
    pub groups: Vec<ConsolidationQueueGroup>,
    pub active_session: Option<ConsolidationSessionView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartConsolidationInput {
    pub concept_ids: Option<Vec<String>>,
    pub max_items: Option<usize>,
    pub include_upcoming_if_none_due: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitConsolidationAnswerInput {
    pub session_id: String,
    pub user_text: String,
    pub whiteboard_png_base64: Option<String>,
    pub whiteboard_strokes_json: Option<String>,
    pub timer_gems_available: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendConsolidationMentorMessageInput {
    pub session_id: String,
    pub user_text: String,
    pub whiteboard_png_base64: Option<String>,
    pub whiteboard_strokes_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConsolidationTimerInput {
    pub session_id: String,
    pub item_index: usize,
    pub timer_stage: String,
    pub timer_seconds_left: Option<i64>,
}

// ============================================================================
// OFFICIAL RUST FSRS SPACED-REPETITION ENGINE
// ============================================================================

const DESIRED_RETENTION: f32 = 0.90;

pub fn map_performance_to_fsrs_rating(
    marks_awarded: i64,
    marks_total: i64,
    rating_id: &str,
) -> FsrsRating {
    let total = marks_total.max(1);
    let ratio = (marks_awarded as f64) / (total as f64);

    if marks_awarded <= 0 || matches!(rating_id, "blunder" | "miss") {
        FsrsRating::Again
    } else if ratio < 0.5 || matches!(rating_id, "mistake" | "inaccuracy") {
        FsrsRating::Hard
    } else if marks_awarded >= total && matches!(rating_id, "brilliant" | "great") {
        FsrsRating::Easy
    } else {
        FsrsRating::Good
    }
}

pub fn format_interval_label(days: f64) -> String {
    if days < 1.0 / 24.0 {
        let mins = (days * 1440.0).round().max(10.0) as i64;
        format!("In {mins}m")
    } else if days < 1.0 {
        let hrs = (days * 24.0).round().max(1.0) as i64;
        format!("In {hrs}h")
    } else {
        let d = days.round().max(1.0) as i64;
        if d == 1 {
            "Tomorrow".into()
        } else {
            format!("In {d}d")
        }
    }
}

pub fn format_due_label(due_at: &DateTime<Utc>, now: &DateTime<Utc>) -> (bool, String) {
    let delta = *due_at - *now;
    if delta <= Duration::zero() {
        return (true, "Due now".into());
    }
    let hours = delta.num_minutes() as f64 / 60.0;
    if hours < 1.0 {
        let mins = delta.num_minutes().max(1);
        (false, format!("In {mins}m"))
    } else if hours < 24.0 {
        (false, format!("In {}h", hours.round().max(1.0) as i64))
    } else {
        let days = (hours / 24.0).round().max(1.0) as i64;
        if days == 1 {
            (false, "Tomorrow".into())
        } else {
            (false, format!("In {days}d"))
        }
    }
}

fn compute_retrievability_pct(
    stability: f64,
    difficulty: f64,
    last_reviewed_at: Option<&str>,
    now: &DateTime<Utc>,
) -> i64 {
    if stability <= 0.01 {
        return 50;
    }
    let days_elapsed = last_reviewed_at
        .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
        .map(|dt| {
            let secs = (*now - dt.with_timezone(&Utc)).num_seconds().max(0);
            secs as f32 / 86400.0
        })
        .unwrap_or(0.0);

    let mem = MemoryState {
        stability: stability.max(0.1) as f32,
        difficulty: difficulty.clamp(1.0, 10.0) as f32,
    };
    let r = current_retrievability(mem, days_elapsed, FSRS5_DEFAULT_DECAY);
    (r.clamp(0.0, 1.0) * 100.0).round() as i64
}

/// Applies an official FSRS review update for `concept_id` and persists to `fsrs_states`.
pub fn record_concept_review(
    db: &Database,
    concept_id: &str,
    rating: FsrsRating,
) -> AppResult<FsrsOutcome> {
    let now = Utc::now();
    let existing = db.get_fsrs_row(concept_id)?;

    let (prev_memory, days_elapsed, prev_reps, prev_lapses) = match existing {
        Some((stab, diff, reps, lapses, last_rev)) if reps > 0 && stab > 0.01 => {
            let elapsed = last_rev
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| {
                    let days = (now - dt.with_timezone(&Utc)).num_seconds().max(0) as f64 / 86400.0;
                    days.round().max(0.0) as u32
                })
                .unwrap_or(0);
            (
                Some(MemoryState {
                    stability: stab as f32,
                    difficulty: diff.clamp(1.0, 10.0) as f32,
                }),
                elapsed,
                reps,
                lapses,
            )
        }
        Some((_, _, reps, lapses, _)) => (None, 0, reps, lapses),
        None => (None, 0, 0, 0),
    };

    let fsrs = FSRS::new(Some(&[]))
        .map_err(|e| AppError::State(format!("Failed to initialize FSRS scheduler: {e}")))?;
    let next_states = fsrs
        .next_states(prev_memory, DESIRED_RETENTION, days_elapsed)
        .map_err(|e| AppError::State(format!("FSRS next_states calculation failed: {e}")))?;

    let chosen = match rating {
        FsrsRating::Again => next_states.again,
        FsrsRating::Hard => next_states.hard,
        FsrsRating::Good => next_states.good,
        FsrsRating::Easy => next_states.easy,
    };

    let mut next_interval_days = (chosen.interval as f64).max(0.0);
    let next_state_str = match rating {
        FsrsRating::Again => {
            // Re-review promptly in ~15 minutes on lapse/miss
            if next_interval_days < 0.02 || prev_reps > 0 {
                next_interval_days = 15.0 / 1440.0;
            }
            if prev_reps > 0 { "relearning" } else { "learning" }
        }
        FsrsRating::Hard => {
            if next_interval_days < 0.25 {
                next_interval_days = 0.5;
            }
            "review"
        }
        FsrsRating::Good | FsrsRating::Easy => {
            if next_interval_days < 1.0 {
                next_interval_days = 1.0;
            }
            "review"
        }
    };

    let next_reps = prev_reps + 1;
    let next_lapses = if rating == FsrsRating::Again {
        prev_lapses + 1
    } else {
        prev_lapses
    };

    let next_due = now + Duration::seconds((next_interval_days * 86400.0).round() as i64);
    let next_due_iso = next_due.to_rfc3339();
    let now_iso = now.to_rfc3339();
    let stability = (chosen.memory.stability as f64).max(0.1);
    let difficulty = (chosen.memory.difficulty as f64).clamp(1.0, 10.0);

    db.upsert_fsrs_row(
        concept_id,
        stability,
        difficulty,
        days_elapsed as f64,
        next_interval_days,
        next_reps,
        next_lapses,
        next_state_str,
        &next_due_iso,
        Some(&now_iso),
    )?;

    Ok(FsrsOutcome {
        rating: rating.label().to_string(),
        next_interval_days,
        next_interval_label: format_interval_label(next_interval_days),
        next_due_at: next_due_iso,
        stability: (stability * 100.0).round() / 100.0,
        difficulty: (difficulty * 100.0).round() / 100.0,
        retrievability_pct: 100,
    })
}

/// Ensures concepts from previously taught/completed lessons have an initial FSRS row
/// so users immediately see their studied concepts in the Consolidation Queue.
pub fn backfill_taught_concepts_into_fsrs(db: &Database) -> AppResult<()> {
    let conn = db.lock_conn()?;
    let now_iso = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT OR IGNORE INTO fsrs_states (
            concept_id, stability, difficulty, elapsed_days, scheduled_days,
            reps, lapses, state, due_at, last_reviewed_at
         )
         SELECT c.id, 1.5, 5.0, 0.0, 0.0, 0, 0, 'new', ?1, NULL
         FROM concepts c
         JOIN lessons l ON l.id = c.lesson_id
         WHERE l.status IN ('completed', 'in_progress')
            OR EXISTS (SELECT 1 FROM session_messages sm WHERE sm.concept_id = c.id)",
        params![now_iso],
    )?;
    Ok(())
}

// ============================================================================
// CONSOLIDATION QUEUE & DYNAMIC 5-MIN RECALL GENERATOR
// ============================================================================

pub fn get_consolidation_queue(db: &Database) -> AppResult<ConsolidationQueueView> {
    backfill_taught_concepts_into_fsrs(db)?;
    let now = Utc::now();
    let raw_items = db.list_fsrs_queue_items()?;

    let mut due_count = 0usize;
    let mut grouped: BTreeMap<String, ConsolidationQueueGroup> = BTreeMap::new();

    for row in raw_items {
        let due_dt = DateTime::parse_from_rfc3339(&row.due_at)
            .map(|d| d.with_timezone(&Utc))
            .unwrap_or(now);
        let (is_due, due_label) = format_due_label(&due_dt, &now);
        if is_due {
            due_count += 1;
        }
        let retrievability_pct = compute_retrievability_pct(
            row.stability,
            row.difficulty,
            row.last_reviewed_at.as_deref(),
            &now,
        );

        let group_label = match &row.topic_title {
            Some(t) if !t.trim().is_empty() => format!("{} · {}", row.course_title, t),
            _ => format!("{} · {}", row.course_title, row.lesson_title),
        };
        let group_key = format!(
            "{}::{}",
            row.course_id,
            row.topic_title.as_deref().unwrap_or(&row.lesson_id)
        );

        let item = ConsolidationQueueItem {
            concept_id: row.concept_id,
            concept_title: row.concept_title,
            lesson_id: row.lesson_id,
            lesson_title: row.lesson_title,
            course_id: row.course_id,
            course_title: row.course_title.clone(),
            topic_title: row.topic_title.clone(),
            is_due,
            due_label,
            due_at: row.due_at,
            retrievability_pct,
            stability_days: (row.stability * 10.0).round() / 10.0,
            difficulty: (row.difficulty * 10.0).round() / 10.0,
            reps: row.reps,
            lapses: row.lapses,
            state: row.state,
            last_reviewed_at: row.last_reviewed_at,
        };

        let entry = grouped.entry(group_key.clone()).or_insert_with(|| {
            ConsolidationQueueGroup {
                group_key,
                label: group_label,
                course_title: row.course_title,
                topic_title: row.topic_title,
                due_count: 0,
                items: vec![],
            }
        });
        if is_due {
            entry.due_count += 1;
        }
        entry.items.push(item);
    }

    let mut groups: Vec<ConsolidationQueueGroup> = grouped.into_values().collect();
    for g in &mut groups {
        g.items.sort_by(|a, b| {
            b.is_due
                .cmp(&a.is_due)
                .then_with(|| a.retrievability_pct.cmp(&b.retrievability_pct))
                .then_with(|| a.due_at.cmp(&b.due_at))
        });
    }
    groups.sort_by(|a, b| b.due_count.cmp(&a.due_count).then_with(|| a.label.cmp(&b.label)));

    let total_tracked: usize = groups.iter().map(|g| g.items.len()).sum();
    let sprint_items = due_count.min(5).max(if total_tracked > 0 { 1 } else { 0 });
    let potential_sprint_gems = (sprint_items as i64) * 30;
    let active_session = db.get_active_consolidation_session_view()?;

    Ok(ConsolidationQueueView {
        due_count,
        total_tracked,
        potential_sprint_gems,
        groups,
        active_session,
    })
}

fn parse_fallback_question(concept_title: &str, concept_id: &str, question_bank_json: &str) -> QuestionItem {
    if let Ok(mut items) = serde_json::from_str::<Vec<QuestionItem>>(question_bank_json) {
        if let Some(first) = items.drain(..).next() {
            if !first.prompt.trim().is_empty() && !first.criteria.is_empty() {
                return QuestionItem {
                    prompt: frame_as_student_question(&first.prompt, concept_id),
                    marks: first.marks.max(1),
                    source_label: first
                        .source_label
                        .or_else(|| Some(format!("{concept_title} · Recall"))),
                    criteria: first.criteria,
                };
            }
        }
    }

    QuestionItem {
        prompt: frame_as_student_question(
            &format!(
                "Explain '{}' from memory — what is the core mechanism and what exact condition must hold?",
                concept_title
            ),
            concept_id,
        ),
        marks: 3,
        source_label: Some(format!("{concept_title} · Recall")),
        criteria: vec![
            format!("Accurately recalls the core mechanism of {concept_title}"),
            "Links cause and effect clearly without vague hand-waving".into(),
            "States the exact physical or logical condition required".into(),
        ],
    }
}

/// Starts a ~5-minute FSRS Active Recall Consolidation session, dynamically crafting
/// fresh exam-style recall questions + marking schemes via the active AI provider.
pub async fn start_consolidation_session(
    db: &Database,
    input: StartConsolidationInput,
) -> AppResult<ConsolidationSessionView> {
    backfill_taught_concepts_into_fsrs(db)?;
    let queue = get_consolidation_queue(db)?;
    let max_items = input.max_items.unwrap_or(5).clamp(1, 8);
    let include_upcoming = input.include_upcoming_if_none_due.unwrap_or(true);

    let all_items: Vec<ConsolidationQueueItem> = queue
        .groups
        .into_iter()
        .flat_map(|g| g.items)
        .collect();

    let mut chosen_meta: Vec<ConsolidationQueueItem> = if let Some(ref ids) = input.concept_ids {
        let wanted: HashSet<&str> = ids.iter().map(|s| s.as_str()).collect();
        all_items
            .into_iter()
            .filter(|it| wanted.contains(it.concept_id.as_str()))
            .take(max_items)
            .collect()
    } else {
        let mut due_only: Vec<ConsolidationQueueItem> = all_items
            .iter()
            .filter(|it| it.is_due)
            .cloned()
            .collect();
        due_only.sort_by(|a, b| {
            a.retrievability_pct
                .cmp(&b.retrievability_pct)
                .then_with(|| a.due_at.cmp(&b.due_at))
        });

        if due_only.is_empty() && include_upcoming {
            let mut upcoming = all_items;
            upcoming.sort_by(|a, b| {
                a.retrievability_pct
                    .cmp(&b.retrievability_pct)
                    .then_with(|| a.due_at.cmp(&b.due_at))
            });
            upcoming.into_iter().take(max_items).collect()
        } else {
            due_only.into_iter().take(max_items).collect()
        }
    };

    if chosen_meta.is_empty() {
        // Fallback: if no concepts have been taught yet, pull up to 3 concepts from existing courses so user can still practice!
        let fallback_concepts = db.list_any_concepts_for_recall(max_items)?;
        if fallback_concepts.is_empty() {
            return Err(AppError::Validation(
                "No concepts available to consolidate yet. Create or complete a lesson first!".into(),
            ));
        }
        chosen_meta = fallback_concepts;
    }

    // Gather concept details & optional Context Vault snippets
    let mut concept_rows = Vec::new();
    for meta in &chosen_meta {
        if let Ok(rec) = db.get_concept_by_id(&meta.concept_id) {
            concept_rows.push((meta.clone(), rec));
        }
    }
    if concept_rows.is_empty() {
        return Err(AppError::Validation("Selected concepts could not be loaded.".into()));
    }

    // Dynamically generate fresh mock-exam recall questions via configured AI provider (with clean fallback)
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();

    let mut generated_map: BTreeMap<String, QuestionItem> = BTreeMap::new();
    if provider_id != "mock_demo" {
        let provider = resolve_provider(&provider_id, &cfg);
        let schema = json!({
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "conceptId": { "type": "string" },
                            "prompt": { "type": "string" },
                            "marks": { "type": "integer" },
                            "sourceLabel": { "type": "string" },
                            "criteria": { "type": "array", "items": { "type": "string" } }
                        },
                        "required": ["conceptId", "prompt", "marks", "criteria"]
                    }
                }
            },
            "required": ["items"]
        });

        let concept_briefs: String = concept_rows
            .iter()
            .map(|(m, c)| {
                format!(
                    "- conceptId={} | Course: {} | Concept: {} | Teaching Goal: {} | Stability: {:.1}d | Retrievability: {}%",
                    c.id, m.course_title, c.title, c.teaching_goal, m.stability_days, m.retrievability_pct
                )
            })
            .collect::<Vec<_>>()
            .join("\n");

        let sys = "You are Explainee's FSRS Active Recall Question Designer. \
For each concept below, craft ONE crisp, exam-grade active recall question (2–4 marks) with an explicit mark-scheme `criteria` list. \
Write every `prompt` organically in varied peer-student voice asking for help — NEVER reuse a stock opening like \"I'm stuck on a problem...\" across items! \
Return strictly valid JSON matching the schema.";

        let req = LlmRequest {
            system_prompt: sys.into(),
            messages: vec![LlmMessage {
                role: "user".into(),
                content: format!(
                    "Design fresh active-recall questions for this 5-minute spaced-repetition sprint:\n{concept_briefs}"
                ),
                image_paths: vec![],
            }],
            json_schema: Some(schema),
            session_id: None,
            mcp_config_json: None,
            max_tokens: Some(1600),
        };

        if let Ok(resp) = provider.complete(req).await {
            if let Some(parsed) = resp.parsed_json {
                if let Some(arr) = parsed["items"].as_array() {
                    for entry in arr {
                        let cid = entry["conceptId"].as_str().unwrap_or_default().to_string();
                        let prompt = entry["prompt"].as_str().unwrap_or_default().trim().to_string();
                        let marks = entry["marks"].as_i64().unwrap_or(3).clamp(1, 6);
                        let source_label = entry["sourceLabel"].as_str().map(|s| s.to_string());
                        let criteria: Vec<String> = entry["criteria"]
                            .as_array()
                            .map(|a| {
                                a.iter()
                                    .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                                    .filter(|s| !s.is_empty())
                                    .collect()
                            })
                            .unwrap_or_default();

                        if !cid.is_empty() && !prompt.is_empty() && !criteria.is_empty() {
                            generated_map.insert(
                                cid,
                                QuestionItem {
                                    prompt,
                                    marks,
                                    source_label,
                                    criteria,
                                },
                            );
                        }
                    }
                }
            }
        }
    }

    let mut items: Vec<ConsolidationItemState> = Vec::new();
    for (meta, rec) in concept_rows {
        let q = generated_map.remove(&rec.id).unwrap_or_else(|| {
            parse_fallback_question(&rec.title, &rec.id, &rec.question_bank_json)
        });
        let total_marks = q.marks.max(q.criteria.len() as i64).max(1);
        items.push(ConsolidationItemState {
            concept_id: rec.id.clone(),
            concept_title: rec.title.clone(),
            course_id: meta.course_id,
            course_title: meta.course_title,
            topic_title: meta.topic_title,
            lesson_id: meta.lesson_id,
            lesson_title: meta.lesson_title,
            teaching_goal: if rec.teaching_goal.trim().is_empty() {
                format!("Recall and explain '{}' accurately in your own words.", rec.title)
            } else {
                rec.teaching_goal
            },
            question_prompt: q.prompt,
            marks: total_marks,
            source_label: q
                .source_label
                .unwrap_or_else(|| format!("{} · Recall", rec.title)),
            criteria: q.criteria,
            cleared_indices: vec![],
            first_attempt_done: false,
            first_attempt_marks: 0,
            mastered: false,
            timer_stage: "S1".into(),
            timer_seconds_left: Some(120),
            fsrs_outcome: None,
        });
    }

    let first = &items[0];
    let now_iso = Utc::now().to_rfc3339();
    let opening_student = ConsolidationMessage {
        id: Uuid::new_v4().to_string(),
        item_index: 0,
        concept_id: first.concept_id.clone(),
        channel: "student".into(),
        sender_role: "student".into(),
        content: first.question_prompt.clone(),
        has_whiteboard: false,
        whiteboard_snapshot_path: None,
        whiteboard_preview_data_url: None,
        whiteboard_strokes_json: None,
        chess_rating: None,
        marks_awarded: None,
        marks_total: Some(first.marks),
        marks_label: Some(format!("{} marks", first.marks)),
        source_label: Some(first.source_label.clone()),
        evaluation: None,
        fsrs_outcome: None,
        gems_awarded: 0,
        created_at: now_iso.clone(),
    };
    let opening_mentor = ConsolidationMessage {
        id: Uuid::new_v4().to_string(),
        item_index: 0,
        concept_id: first.concept_id.clone(),
        channel: "mentor".into(),
        sender_role: "mentor".into(),
        content: format!(
            "Active recall on '{}': explain the mechanism clearly in your own words without notes. Message or speak to me anytime if you need a spoiler-free Socratic nudge.",
            first.concept_title
        ),
        has_whiteboard: false,
        whiteboard_snapshot_path: None,
        whiteboard_preview_data_url: None,
        whiteboard_strokes_json: None,
        chess_rating: None,
        marks_awarded: None,
        marks_total: None,
        marks_label: None,
        source_label: None,
        evaluation: None,
        fsrs_outcome: None,
        gems_awarded: 0,
        created_at: now_iso,
    };

    // Cancel any existing active consolidation session cleanly before creating a new sprint
    db.cancel_all_active_consolidation_sessions()?;
    let session_id = db.create_consolidation_session(&items, &[opening_student, opening_mentor])?;
    db.get_consolidation_session_view(&session_id)
}

fn save_consolidation_whiteboard(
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

    let rel = format!("whiteboards/recall_{session_id}_{msg_id}.png");
    let full = db.app_data_dir().join(&rel);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&full, bytes)?;
    Ok((rel, full))
}

pub async fn submit_consolidation_answer(
    db: &Database,
    input: SubmitConsolidationAnswerInput,
) -> AppResult<ConsolidationSessionView> {
    let trimmed = input.user_text.trim();
    let has_whiteboard_input = input
        .whiteboard_png_base64
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    if trimmed.is_empty() && !has_whiteboard_input {
        return Err(AppError::Validation(
            "Answer cannot be empty — type an explanation or draw on the whiteboard.".into(),
        ));
    }

    let (status, current_idx, mut items, mut messages, mut total_gems, mut total_xp) =
        db.get_consolidation_session_raw(&input.session_id)?;
    if status != "active" {
        return Err(AppError::Validation("Consolidation sprint is no longer active.".into()));
    }
    let item = items
        .get_mut(current_idx)
        .ok_or_else(|| AppError::Validation("Active recall item not found".into()))?;

    let is_first_attempt = !item.first_attempt_done;
    let was_already_mastered = item.mastered;
    let already_cleared: HashSet<usize> = item.cleared_indices.iter().copied().collect();
    let total_marks = item.marks.max(item.criteria.len() as i64).max(1);

    let user_msg_id = Uuid::new_v4().to_string();
    let mut wb_rel: Option<String> = None;
    let mut image_paths = Vec::new();
    if let Some(ref b64) = input.whiteboard_png_base64 {
        if !b64.trim().is_empty() {
            let (rel, full) =
                save_consolidation_whiteboard(db, &input.session_id, &user_msg_id, b64)?;
            wb_rel = Some(rel);
            image_paths.push(full);
        }
    }
    let wb_strokes = if wb_rel.is_some() {
        input.whiteboard_strokes_json.clone()
    } else {
        None
    };

    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();

    let (newly_cleared, concise, misconception, llm_suggested, rationale, mut student_reply) =
        if provider_id == "mock_demo" {
            let (idxs, concise_val, misc, rat, reply) =
                heuristic_evaluate(trimmed, &item.criteria, &already_cleared, wb_rel.is_some());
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

            let criteria_list = item
                .criteria
                .iter()
                .enumerate()
                .map(|(i, c)| format!("[{}] {} (already_cleared={})", i, c, already_cleared.contains(&i)))
                .collect::<Vec<_>>()
                .join("\n");

            let (student_name, student_persona) =
                crate::gamification::student_persona_prompt(&bootstrap.profile.active_student_agent_id);
            let (mentor_name, mentor_persona) =
                crate::gamification::mentor_persona_prompt(&bootstrap.profile.active_mentor_agent_id);

            let sys = format!(
                "You produce TWO COMPLETELY SEPARATE outputs for Explainee's Dual-Agent Teaching Arena:\n\
1. {mentor_name} (Teaching Mentor & Marker -> `newlyClearedIndices`, `concise`, `misconception`, `suggestedRating`, `rationale`):\n\
   - Persona: {mentor_persona}\n\
   - Fairly and non-pedantically grade the learner's explanation (and attached whiteboard PNG via Read if provided) against the mark scheme.\n\
   - NEVER rate a partial-credit answer as `blunder` — reserve `blunder` strictly for 0-mark wrong/nonsensical answers.\n\
   - In `rationale`, NEVER reveal or quote ANY uncleared mark-scheme criterion or exact formula.\n\
2. {student_name} (Student Persona -> `studentFollowUp`):\n\
   - Persona: {student_persona}\n\
   - Write STRICTLY in-character as a curious classmate/peer student who is LEARNING from the user and has NO knowledge of any mark scheme, marks, or grades!\n\
   - CRITICAL: `studentFollowUp` MUST NEVER grade the user, NEVER mention marks, points, M1/A1, mark schemes, rubrics, or say examiner phrases like 'good recall', 'you missed 2 marks', or 'correct answer'.\n\
   - React naturally like a fellow student: if everything is now clear (all criteria cleared), thank the learner warmly in 1–2 short sentences saying it totally makes sense now and ask ZERO new questions! If something is still unexplained, ask ONE genuine, curious classmate question about the part you still don't get (never revealing the hidden answer)."
            );

            let learner_answer_for_prompt = if trimmed.is_empty() && wb_rel.is_some() {
                "(No typed text — learner submitted a handwritten/drawn answer directly on the attached whiteboard image. Inspect the attached PNG carefully via Read and grade their whiteboard work against the mark scheme.)"
            } else {
                trimmed
            };

            let prompt = format!(
                "ACTIVE RECALL CONCEPT: {}\nQUESTION ({} marks): {}\nALREADY_MASTERED: {}\nMARK SCHEME:\n{}\n\nLEARNER ANSWER:\n{}\nWHITEBOARD_ATTACHED: {}",
                item.concept_title,
                total_marks,
                item.question_prompt,
                was_already_mastered,
                criteria_list,
                learner_answer_for_prompt,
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
                    json_schema: Some(eval_schema),
                    session_id: None,
                    mcp_config_json: None,
                    max_tokens: Some(900),
                })
                .await?;

            if let Some(parsed) = resp.parsed_json {
                let idxs: Vec<usize> = parsed["newlyClearedIndices"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_u64().map(|n| n as usize))
                            .filter(|i| *i < item.criteria.len() && !already_cleared.contains(i))
                            .collect()
                    })
                    .unwrap_or_default();
                let concise = parsed["concise"].as_bool().unwrap_or(false);
                let misconception = parsed["misconception"].as_bool().unwrap_or(false);
                let suggested = parsed["suggestedRating"].as_str().map(|s| s.to_string());
                let rationale = parsed["rationale"]
                    .as_str()
                    .unwrap_or("Evaluated against active recall mark scheme.")
                    .to_string();
                let follow_up = parsed["studentFollowUp"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Nice recall — ready for the next item whenever you are!")
                    .to_string();
                (idxs, concise, misconception, suggested, rationale, follow_up)
            } else {
                let (idxs, concise_val, misc, rat, _) =
                    heuristic_evaluate(trimmed, &item.criteria, &already_cleared, wb_rel.is_some());
                (idxs, concise_val, misc, None, rat, resp.text.trim().to_string())
            }
        };

    // Update cleared criteria
    let mut cleared_set = already_cleared;
    for idx in &newly_cleared {
        cleared_set.insert(*idx);
    }
    let mut sorted_cleared: Vec<usize> = cleared_set.iter().copied().collect();
    sorted_cleared.sort_unstable();
    item.cleared_indices = sorted_cleared;

    let marks_awarded = if is_first_attempt {
        let awarded = (cleared_set.len() as i64).min(total_marks);
        item.first_attempt_done = true;
        item.first_attempt_marks = awarded;
        awarded
    } else {
        item.first_attempt_marks
    };

    let just_mastered = !was_already_mastered && cleared_set.len() >= item.criteria.len();
    if cleared_set.len() >= item.criteria.len() {
        item.mastered = true;
    }

    if just_mastered && student_reply.contains('?') {
        student_reply = format!(
            "Oh, that makes total sense now! Thanks for explaining '{}' so clearly — I think I've got it.",
            item.concept_title
        );
    }

    let word_count = trimmed.split_whitespace().count();
    let rating_id = calibrate_chess_rating(
        llm_suggested.as_deref(),
        marks_awarded,
        total_marks,
        newly_cleared.len(),
        is_first_attempt,
        was_already_mastered,
        concise,
        word_count,
        misconception,
    );

    // Record official FSRS memory update on the first scored attempt for this recall item!
    let fsrs_outcome = if is_first_attempt {
        let fsrs_rating = map_performance_to_fsrs_rating(marks_awarded, total_marks, rating_id);
        let outcome = record_concept_review(db, &item.concept_id, fsrs_rating)?;
        item.fsrs_outcome = Some(outcome.clone());
        Some(outcome)
    } else {
        item.fsrs_outcome.clone()
    };

    // Mark-scaled integer gems (0 marks = 0 gems!)
    let mark_ratio = if total_marks > 0 && marks_awarded > 0 {
        (marks_awarded as f64 / total_marks as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let base_gems = if is_first_attempt && marks_awarded > 0 {
        ((input.timer_gems_available.max(0) as f64) * mark_ratio).round() as i64
    } else {
        0
    };
    let base_xp = if just_mastered {
        20
    } else if !newly_cleared.is_empty() {
        10
    } else if is_first_attempt && marks_awarded > 0 {
        5
    } else {
        0
    };

    let gems_awarded = if base_gems > 0 || base_xp > 0 {
        let (final_xp, final_gems) = db.award_xp_and_gems(base_xp, base_gems)?;
        total_gems += final_gems;
        total_xp += final_xp;
        final_gems
    } else {
        0
    };

    let redacted_criteria = build_redacted_criteria(&item.criteria, &cleared_set);
    let evaluation = RatingEvaluation {
        rating_id: rating_id.to_string(),
        marks_awarded,
        marks_total: total_marks,
        is_first_attempt,
        is_post_mastery_followup: was_already_mastered,
        concise: concise && marks_awarded >= total_marks && is_first_attempt,
        rationale,
        criteria: redacted_criteria,
    };

    let concept_id_clone = item.concept_id.clone();

    messages.push(ConsolidationMessage {
        id: user_msg_id,
        item_index: current_idx,
        concept_id: concept_id_clone.clone(),
        channel: "student".into(),
        sender_role: "user".into(),
        content: trimmed.to_string(),
        has_whiteboard: wb_rel.is_some(),
        whiteboard_snapshot_path: wb_rel,
        whiteboard_preview_data_url: None, // hydrated dynamically from disk when building view
        whiteboard_strokes_json: wb_strokes,
        chess_rating: Some(rating_id.to_string()),
        marks_awarded: if was_already_mastered { None } else { Some(marks_awarded) },
        marks_total: if was_already_mastered { None } else { Some(total_marks) },
        marks_label: None,
        source_label: None,
        evaluation: Some(evaluation),
        fsrs_outcome: if is_first_attempt { fsrs_outcome } else { None },
        gems_awarded,
        created_at: Utc::now().to_rfc3339(),
    });

    messages.push(ConsolidationMessage {
        id: Uuid::new_v4().to_string(),
        item_index: current_idx,
        concept_id: concept_id_clone,
        channel: "student".into(),
        sender_role: "student".into(),
        content: student_reply,
        has_whiteboard: false,
        whiteboard_snapshot_path: None,
        whiteboard_preview_data_url: None,
        whiteboard_strokes_json: None,
        chess_rating: None,
        marks_awarded: None,
        marks_total: None,
        marks_label: None,
        source_label: None,
        evaluation: None,
        fsrs_outcome: None,
        gems_awarded: 0,
        created_at: Utc::now().to_rfc3339(),
    });

    db.save_consolidation_session(
        &input.session_id,
        &status,
        current_idx,
        &items,
        &messages,
        total_gems,
        total_xp,
    )?;

    db.get_consolidation_session_view(&input.session_id)
}

pub async fn send_consolidation_mentor_message(
    db: &Database,
    input: SendConsolidationMentorMessageInput,
) -> AppResult<ConsolidationSessionView> {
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

    let (status, current_idx, items, mut messages, total_gems, total_xp) =
        db.get_consolidation_session_raw(&input.session_id)?;
    let item = items
        .get(current_idx)
        .ok_or_else(|| AppError::Validation("Active recall item not found".into()))?;

    let msg_id = Uuid::new_v4().to_string();
    let mut wb_rel = None;
    let mut image_paths = Vec::new();
    if let Some(ref b64) = input.whiteboard_png_base64 {
        if !b64.trim().is_empty() {
            let (rel, full) = save_consolidation_whiteboard(db, &input.session_id, &msg_id, b64)?;
            wb_rel = Some(rel);
            image_paths.push(full);
        }
    }
    let has_wb = wb_rel.is_some();
    let wb_strokes = if has_wb {
        input.whiteboard_strokes_json.clone()
    } else {
        None
    };

    messages.push(ConsolidationMessage {
        id: msg_id,
        item_index: current_idx,
        concept_id: item.concept_id.clone(),
        channel: "mentor".into(),
        sender_role: "user".into(),
        content: trimmed.to_string(),
        has_whiteboard: has_wb,
        whiteboard_snapshot_path: wb_rel,
        whiteboard_preview_data_url: None,
        whiteboard_strokes_json: wb_strokes,
        chess_rating: None,
        marks_awarded: None,
        marks_total: None,
        marks_label: None,
        source_label: None,
        evaluation: None,
        fsrs_outcome: None,
        gems_awarded: 0,
        created_at: Utc::now().to_rfc3339(),
    });

    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();

    let cleared_set: HashSet<usize> = item.cleared_indices.iter().copied().collect();
    let remaining = item.criteria.len().saturating_sub(cleared_set.len());

    let mentor_history: String = messages
        .iter()
        .filter(|m| m.item_index == current_idx && m.channel == "mentor")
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

    let hidden_criteria_for_mentor: String = item
        .criteria
        .iter()
        .enumerate()
        .filter(|(i, _)| !cleared_set.contains(i))
        .map(|(i, c)| format!("- Point {} (HIDDEN — DO NOT REVEAL OR QUOTE): {}", i + 1, c))
        .collect::<Vec<_>>()
        .join("\n");

    let mentor_reply = if provider_id == "mock_demo" {
        if has_wb && trimmed.is_empty() {
            format!(
                "I can see your whiteboard sketch for '{}'! Try linking what you drew to the exact condition or variable relationship before sending your recall answer. ({} point{} remaining.)",
                item.concept_title, remaining, if remaining == 1 { "" } else { "s" }
            )
        } else if remaining == 0 {
            "You've already covered every core point on this recall card! Click Next Card whenever you're ready.".into()
        } else {
            let turn_count = messages
                .iter()
                .filter(|m| m.item_index == current_idx && m.channel == "mentor" && m.sender_role == "user")
                .count();
            let hints = [
                format!(
                    "Start by listing the key physical quantities involved in '{}' and what changes first — then connect them step by step. ({} point{} remaining.)",
                    item.concept_title, remaining, if remaining == 1 { "" } else { "s" }
                ),
                "Check the exact relationship between the relevant variables and units, then explain the causal condition concisely to your student.".into(),
                format!(
                    "Try sketching the setup for '{}' on the whiteboard and stating what condition separates the observed outcome from the opposite case.",
                    item.concept_title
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
You are supporting the learner as {mentor_name} during an FSRS active-recall session. \
Respond directly to what the learner just asked — NEVER repeat yourself and NEVER brush them off with 'look it up in your data booklet'. \
HELPFUL SCAFFOLDING RULE: If the learner asks for a forgotten formula or relationship, explicitly name the relevant physical quantities/variables and their meanings or units, and guide them to assemble the relationship themselves without giving away the solved exam answer. \
ANTI-SPOILER GUARDRAIL: You see the hidden remaining mark-scheme points strictly so you know which direction to nudge toward — NEVER quote them or hand over the final answer directly (2–4 sentences). \
If a whiteboard image is attached, inspect it via Read and comment specifically on their sketch."
        );

        let learner_msg_for_prompt = if trimmed.is_empty() && has_wb {
            "(No typed text — learner shared their current whiteboard drawing directly with you. Inspect the attached PNG carefully via Read and give concise, spoiler-free Socratic feedback on what they drew.)"
        } else {
            trimmed
        };
        let prompt = format!(
            "RECALL CONCEPT: {}\nSPOILER-FREE GOAL: {}\nREMAINING UNEXPLAINED POINTS ({}):\n{}\n\nRECENT MENTOR CHAT:\n{}\n\nLATEST LEARNER MESSAGE: {}\nWHITEBOARD_ATTACHED: {}",
            item.concept_title,
            item.teaching_goal,
            remaining,
            hidden_criteria_for_mentor,
            mentor_history,
            learner_msg_for_prompt,
            has_wb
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

    messages.push(ConsolidationMessage {
        id: Uuid::new_v4().to_string(),
        item_index: current_idx,
        concept_id: item.concept_id.clone(),
        channel: "mentor".into(),
        sender_role: "mentor".into(),
        content: mentor_reply,
        has_whiteboard: false,
        whiteboard_snapshot_path: None,
        whiteboard_preview_data_url: None,
        whiteboard_strokes_json: None,
        chess_rating: None,
        marks_awarded: None,
        marks_total: None,
        marks_label: None,
        source_label: None,
        evaluation: None,
        fsrs_outcome: None,
        gems_awarded: 0,
        created_at: Utc::now().to_rfc3339(),
    });

    db.save_consolidation_session(
        &input.session_id,
        &status,
        current_idx,
        &items,
        &messages,
        total_gems,
        total_xp,
    )?;

    db.get_consolidation_session_view(&input.session_id)
}

pub fn advance_consolidation_item(
    db: &Database,
    session_id: &str,
) -> AppResult<ConsolidationSessionView> {
    let (_status, current_idx, items, mut messages, total_gems, mut total_xp) =
        db.get_consolidation_session_raw(session_id)?;

    let next_idx = current_idx + 1;
    if next_idx >= items.len() {
        // Sprint complete! Award consolidation completion XP bonus + record daily streak completion
        let (awarded_xp, _) = db.award_xp_and_gems(25, 0)?;
        total_xp += awarded_xp;
        let _ = db.record_daily_completion("consolidation");
        db.save_consolidation_session(
            session_id,
            "completed",
            current_idx,
            &items,
            &messages,
            total_gems,
            total_xp,
        )?;
        return db.get_consolidation_session_view(session_id);
    }

    let next_item = &items[next_idx];
    let now_iso = Utc::now().to_rfc3339();
    if !messages.iter().any(|m| m.item_index == next_idx && m.channel == "student") {
        messages.push(ConsolidationMessage {
            id: Uuid::new_v4().to_string(),
            item_index: next_idx,
            concept_id: next_item.concept_id.clone(),
            channel: "student".into(),
            sender_role: "student".into(),
            content: next_item.question_prompt.clone(),
            has_whiteboard: false,
            whiteboard_snapshot_path: None,
            whiteboard_preview_data_url: None,
            whiteboard_strokes_json: None,
            chess_rating: None,
            marks_awarded: None,
            marks_total: Some(next_item.marks),
            marks_label: Some(format!("{} marks", next_item.marks)),
            source_label: Some(next_item.source_label.clone()),
            evaluation: None,
            fsrs_outcome: None,
            gems_awarded: 0,
            created_at: now_iso.clone(),
        });
    }
    if !messages.iter().any(|m| m.item_index == next_idx && m.channel == "mentor") {
        messages.push(ConsolidationMessage {
            id: Uuid::new_v4().to_string(),
            item_index: next_idx,
            concept_id: next_item.concept_id.clone(),
            channel: "mentor".into(),
            sender_role: "mentor".into(),
            content: format!(
                "Active recall on '{}': explain the mechanism clearly in your own words without notes. Message or speak to me anytime if you need a spoiler-free Socratic nudge.",
                next_item.concept_title
            ),
            has_whiteboard: false,
            whiteboard_snapshot_path: None,
            whiteboard_preview_data_url: None,
            whiteboard_strokes_json: None,
            chess_rating: None,
            marks_awarded: None,
            marks_total: None,
            marks_label: None,
            source_label: None,
            evaluation: None,
            fsrs_outcome: None,
            gems_awarded: 0,
            created_at: now_iso,
        });
    }

    db.save_consolidation_session(
        session_id,
        "active",
        next_idx,
        &items,
        &messages,
        total_gems,
        total_xp,
    )?;
    db.get_consolidation_session_view(session_id)
}

pub fn sync_consolidation_timer(
    db: &Database,
    input: SyncConsolidationTimerInput,
) -> AppResult<()> {
    let (status, current_idx, mut items, messages, total_gems, total_xp) =
        db.get_consolidation_session_raw(&input.session_id)?;
    if status != "active" {
        return Ok(());
    }
    if let Some(item) = items.get_mut(input.item_index) {
        if !item.first_attempt_done {
            item.timer_stage = match input.timer_stage.as_str() {
                "S1" | "S2" | "S3" | "INF" => input.timer_stage,
                _ => "S1".into(),
            };
            item.timer_seconds_left = if item.timer_stage == "INF" {
                None
            } else {
                input.timer_seconds_left.map(|s| s.clamp(0, 600))
            };
            db.save_consolidation_session(
                &input.session_id,
                &status,
                current_idx,
                &items,
                &messages,
                total_gems,
                total_xp,
            )?;
        }
    }
    Ok(())
}

pub fn cancel_consolidation_session(db: &Database, session_id: &str) -> AppResult<()> {
    let conn = db.lock_conn()?;
    conn.execute(
        "UPDATE consolidation_sessions SET status = 'cancelled', updated_at = ?1 WHERE id = ?2",
        params![Utc::now().to_rfc3339(), session_id],
    )?;
    Ok(())
}

// ============================================================================
// DATABASE HELPERS FOR FSRS & CONSOLIDATION SESSIONS
// ============================================================================

struct RawFsrsQueueRow {
    concept_id: String,
    concept_title: String,
    lesson_id: String,
    lesson_title: String,
    course_id: String,
    course_title: String,
    topic_title: Option<String>,
    stability: f64,
    difficulty: f64,
    reps: i64,
    lapses: i64,
    state: String,
    due_at: String,
    last_reviewed_at: Option<String>,
}

impl Database {
    fn get_fsrs_row(
        &self,
        concept_id: &str,
    ) -> AppResult<Option<(f64, f64, i64, i64, Option<String>)>> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT stability, difficulty, reps, lapses, last_reviewed_at
             FROM fsrs_states WHERE concept_id = ?1",
            params![concept_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(AppError::from)
    }

    #[allow(clippy::too_many_arguments)]
    fn upsert_fsrs_row(
        &self,
        concept_id: &str,
        stability: f64,
        difficulty: f64,
        elapsed_days: f64,
        scheduled_days: f64,
        reps: i64,
        lapses: i64,
        state: &str,
        due_at: &str,
        last_reviewed_at: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO fsrs_states (
                concept_id, stability, difficulty, elapsed_days, scheduled_days,
                reps, lapses, state, due_at, last_reviewed_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(concept_id) DO UPDATE SET
                stability = excluded.stability,
                difficulty = excluded.difficulty,
                elapsed_days = excluded.elapsed_days,
                scheduled_days = excluded.scheduled_days,
                reps = excluded.reps,
                lapses = excluded.lapses,
                state = excluded.state,
                due_at = excluded.due_at,
                last_reviewed_at = excluded.last_reviewed_at",
            params![
                concept_id,
                stability,
                difficulty,
                elapsed_days,
                scheduled_days,
                reps,
                lapses,
                state,
                due_at,
                last_reviewed_at
            ],
        )?;
        Ok(())
    }

    fn list_fsrs_queue_items(&self) -> AppResult<Vec<RawFsrsQueueRow>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare(
            "SELECT f.concept_id, c.title, l.id, l.title, cr.id, cr.title, t.title,
                    f.stability, f.difficulty, f.reps, f.lapses, f.state, f.due_at, f.last_reviewed_at
             FROM fsrs_states f
             JOIN concepts c ON c.id = f.concept_id
             JOIN lessons l ON l.id = c.lesson_id
             JOIN courses cr ON cr.id = l.course_id
             LEFT JOIN topics t ON t.id = l.topic_id
             ORDER BY f.due_at ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(RawFsrsQueueRow {
                    concept_id: r.get(0)?,
                    concept_title: r.get(1)?,
                    lesson_id: r.get(2)?,
                    lesson_title: r.get(3)?,
                    course_id: r.get(4)?,
                    course_title: r.get(5)?,
                    topic_title: r.get(6)?,
                    stability: r.get(7)?,
                    difficulty: r.get(8)?,
                    reps: r.get(9)?,
                    lapses: r.get(10)?,
                    state: r.get(11)?,
                    due_at: r.get(12)?,
                    last_reviewed_at: r.get(13)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn list_any_concepts_for_recall(&self, limit: usize) -> AppResult<Vec<ConsolidationQueueItem>> {
        let conn = self.lock_conn()?;
        let now_iso = Utc::now().to_rfc3339();
        let mut stmt = conn.prepare(
            "SELECT c.id, c.title, l.id, l.title, cr.id, cr.title, t.title
             FROM concepts c
             JOIN lessons l ON l.id = c.lesson_id
             JOIN courses cr ON cr.id = l.course_id
             LEFT JOIN topics t ON t.id = l.topic_id
             ORDER BY c.created_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt
            .query_map(params![limit as i64], |r| {
                Ok(ConsolidationQueueItem {
                    concept_id: r.get(0)?,
                    concept_title: r.get(1)?,
                    lesson_id: r.get(2)?,
                    lesson_title: r.get(3)?,
                    course_id: r.get(4)?,
                    course_title: r.get(5)?,
                    topic_title: r.get(6)?,
                    is_due: true,
                    due_label: "Due now".into(),
                    due_at: now_iso.clone(),
                    retrievability_pct: 50,
                    stability_days: 1.0,
                    difficulty: 5.0,
                    reps: 0,
                    lapses: 0,
                    state: "new".into(),
                    last_reviewed_at: None,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn cancel_all_active_consolidation_sessions(&self) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE consolidation_sessions SET status = 'cancelled', updated_at = ?1 WHERE status = 'active'",
            params![Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    fn create_consolidation_session(
        &self,
        items: &[ConsolidationItemState],
        messages: &[ConsolidationMessage],
    ) -> AppResult<String> {
        let conn = self.lock_conn()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO consolidation_sessions (
                id, status, current_item_index, items_json, messages_json,
                total_gems_earned, total_xp_earned, started_at, updated_at, completed_at
             ) VALUES (?1, 'active', 0, ?2, ?3, 0, 0, ?4, ?4, NULL)",
            params![
                id,
                serde_json::to_string(items)?,
                serde_json::to_string(messages)?,
                now
            ],
        )?;
        Ok(id)
    }

    #[allow(clippy::too_many_arguments)]
    fn save_consolidation_session(
        &self,
        session_id: &str,
        status: &str,
        current_idx: usize,
        items: &[ConsolidationItemState],
        messages: &[ConsolidationMessage],
        total_gems: i64,
        total_xp: i64,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let now = Utc::now().to_rfc3339();
        let completed_at = if status == "completed" {
            Some(now.clone())
        } else {
            None
        };
        conn.execute(
            "UPDATE consolidation_sessions
             SET status = ?1, current_item_index = ?2, items_json = ?3, messages_json = ?4,
                 total_gems_earned = ?5, total_xp_earned = ?6, updated_at = ?7,
                 completed_at = COALESCE(?8, completed_at)
             WHERE id = ?9",
            params![
                status,
                current_idx as i64,
                serde_json::to_string(items)?,
                serde_json::to_string(messages)?,
                total_gems,
                total_xp,
                now,
                completed_at,
                session_id
            ],
        )?;
        Ok(())
    }

    #[allow(clippy::type_complexity)]
    fn get_consolidation_session_raw(
        &self,
        session_id: &str,
    ) -> AppResult<(
        String,
        usize,
        Vec<ConsolidationItemState>,
        Vec<ConsolidationMessage>,
        i64,
        i64,
    )> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT status, current_item_index, items_json, messages_json,
                    total_gems_earned, total_xp_earned
             FROM consolidation_sessions WHERE id = ?1",
            params![session_id],
            |r| {
                let status: String = r.get(0)?;
                let idx: i64 = r.get(1)?;
                let items_raw: String = r.get(2)?;
                let msgs_raw: String = r.get(3)?;
                let gems: i64 = r.get(4)?;
                let xp: i64 = r.get(5)?;
                Ok((status, idx.max(0) as usize, items_raw, msgs_raw, gems, xp))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Validation(format!("Consolidation session '{session_id}' not found")))
        .map(|(status, idx, items_raw, msgs_raw, gems, xp)| {
            let items: Vec<ConsolidationItemState> =
                serde_json::from_str(&items_raw).unwrap_or_default();
            let msgs: Vec<ConsolidationMessage> =
                serde_json::from_str(&msgs_raw).unwrap_or_default();
            (status, idx, items, msgs, gems, xp)
        })
    }

    fn get_active_consolidation_session_view(&self) -> AppResult<Option<ConsolidationSessionView>> {
        let active_id: Option<String> = {
            let conn = self.lock_conn()?;
            conn.query_row(
                "SELECT id FROM consolidation_sessions WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?
        };
        match active_id {
            Some(id) => Ok(Some(self.get_consolidation_session_view(&id)?)),
            None => Ok(None),
        }
    }

    fn get_consolidation_session_view(&self, session_id: &str) -> AppResult<ConsolidationSessionView> {
        let (status, current_idx, items, mut messages, total_gems, total_xp) =
            self.get_consolidation_session_raw(session_id)?;
        let app_data = self.app_data_dir().to_path_buf();

        for msg in &mut messages {
            if msg.whiteboard_preview_data_url.is_none() {
                if let Some(ref rel) = msg.whiteboard_snapshot_path {
                    if let Ok(bytes) = std::fs::read(app_data.join(rel)) {
                        msg.whiteboard_preview_data_url = Some(format!(
                            "data:image/png;base64,{}",
                            base64::engine::general_purpose::STANDARD.encode(bytes)
                        ));
                    }
                }
            }
        }

        let item_views: Vec<ConsolidationItemView> = items
            .iter()
            .map(|it| {
                let cleared: HashSet<usize> = it.cleared_indices.iter().copied().collect();
                ConsolidationItemView {
                    concept_id: it.concept_id.clone(),
                    concept_title: it.concept_title.clone(),
                    course_title: it.course_title.clone(),
                    topic_title: it.topic_title.clone(),
                    lesson_title: it.lesson_title.clone(),
                    teaching_goal: it.teaching_goal.clone(),
                    marks_awarded: it.first_attempt_marks,
                    marks_total: it.marks,
                    source_label: it.source_label.clone(),
                    first_attempt_done: it.first_attempt_done,
                    mastered: it.mastered,
                    timer_stage: it.timer_stage.clone(),
                    timer_seconds_left: it.timer_seconds_left,
                    criteria: build_redacted_criteria(&it.criteria, &cleared),
                    fsrs_outcome: it.fsrs_outcome.clone(),
                }
            })
            .collect();

        let safe_idx = current_idx.min(item_views.len().saturating_sub(1));
        let active_item = item_views.get(safe_idx).cloned();

        Ok(ConsolidationSessionView {
            session_id: session_id.to_string(),
            status,
            current_item_index: safe_idx,
            total_items: item_views.len(),
            items: item_views,
            active_item,
            messages,
            total_gems_earned: total_gems,
            total_xp_earned: total_xp,
        })
    }
}

// ============================================================================
// WEAK-SPOT & MISSED-CRITERIA POST-MORTEM REPORT
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeakCriterionItem {
    pub index: usize,
    pub text: String,
    pub cleared_later: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeakSpotItem {
    pub concept_id: String,
    pub concept_title: String,
    pub lesson_id: String,
    pub lesson_title: String,
    pub course_id: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub latest_rating: Option<String>,
    pub worst_rating: Option<String>,
    pub last_marks_awarded: i64,
    pub last_marks_total: i64,
    pub lapses: i64,
    pub difficulty: f64,
    pub retrievability_pct: i64,
    pub last_reviewed_at: Option<String>,
    pub question_prompt: String,
    pub missed_criteria: Vec<WeakCriterionItem>,
    pub weakness_score: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeakSpotsReport {
    pub total_weak_concepts: usize,
    pub total_missed_criteria: usize,
    pub total_lapses: i64,
    pub items: Vec<WeakSpotItem>,
}

fn rating_severity(rating_id: &str) -> i64 {
    match rating_id {
        "blunder" => 40,
        "miss" => 32,
        "mistake" => 24,
        "inaccuracy" => 14,
        "book" => 4,
        "good" => 2,
        "excellent" | "best" | "great" | "brilliant" => 0,
        _ => 0,
    }
}

pub fn get_weak_spots_report(db: &Database) -> AppResult<WeakSpotsReport> {
    use crate::lesson_engine::SessionProgressState;
    use std::collections::HashMap;

    #[derive(Default)]
    struct ConceptSignal {
        latest_rating: Option<String>,
        latest_rating_at: Option<String>,
        worst_rating: Option<String>,
        worst_severity: i64,
        last_marks_awarded: i64,
        last_marks_total: i64,
        has_marks_record: bool,
        question_prompt: Option<String>,
        missed_criteria: Vec<WeakCriterionItem>,
    }

    let conn = db.lock_conn()?;
    let now = Utc::now();

    // 1. Load all concepts with course/topic/lesson metadata + optional FSRS state
    struct ConceptMeta {
        concept_id: String,
        concept_title: String,
        lesson_id: String,
        lesson_title: String,
        course_id: String,
        course_title: String,
        topic_title: Option<String>,
        question_bank: Vec<QuestionItem>,
        lapses: i64,
        difficulty: f64,
        retrievability_pct: i64,
        last_reviewed_at: Option<String>,
        has_fsrs: bool,
    }

    let mut metas: HashMap<String, ConceptMeta> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT k.id, k.title, l.id, l.title, c.id, c.title, t.title, k.question_bank_json,
                    f.stability, f.difficulty, f.lapses, f.last_reviewed_at
             FROM concepts k
             JOIN lessons l ON l.id = k.lesson_id
             JOIN courses c ON c.id = l.course_id
             LEFT JOIN topics t ON t.id = l.topic_id
             LEFT JOIN fsrs_states f ON f.concept_id = k.id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, Option<f64>>(8)?,
                r.get::<_, Option<f64>>(9)?,
                r.get::<_, Option<i64>>(10)?,
                r.get::<_, Option<String>>(11)?,
            ))
        })?;

        for row in rows.flatten() {
            let (
                concept_id,
                concept_title,
                lesson_id,
                lesson_title,
                course_id,
                course_title,
                topic_title,
                qbank_json,
                stability_opt,
                diff_opt,
                lapses_opt,
                last_rev_opt,
            ) = row;
            let question_bank: Vec<QuestionItem> =
                serde_json::from_str(&qbank_json).unwrap_or_default();
            let has_fsrs = stability_opt.is_some();
            let stability = stability_opt.unwrap_or(0.0);
            let difficulty = diff_opt.unwrap_or(0.0);
            let lapses = lapses_opt.unwrap_or(0);
            let retrievability_pct = if has_fsrs && stability > 0.01 {
                let elapsed_days = last_rev_opt
                    .as_deref()
                    .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                    .map(|dt| {
                        ((now - dt.with_timezone(&Utc)).num_seconds().max(0) as f64) / 86400.0
                    })
                    .unwrap_or(0.0);
                let mem = MemoryState {
                    stability: stability as f32,
                    difficulty: difficulty as f32,
                };
                (current_retrievability(mem, elapsed_days as f32, FSRS5_DEFAULT_DECAY) * 100.0)
                    .round()
                    .clamp(0.0, 100.0) as i64
            } else {
                100
            };

            metas.insert(
                concept_id.clone(),
                ConceptMeta {
                    concept_id,
                    concept_title,
                    lesson_id,
                    lesson_title,
                    course_id,
                    course_title,
                    topic_title,
                    question_bank,
                    lapses,
                    difficulty,
                    retrievability_pct,
                    last_reviewed_at: last_rev_opt,
                    has_fsrs,
                },
            );
        }
    }

    let mut signals: HashMap<String, ConceptSignal> = HashMap::new();

    // 2. Scan graded lesson session_messages for ratings, first-attempt marks, and missed criteria
    {
        let mut stmt = conn.prepare(
            "SELECT concept_id, chess_rating, marks_awarded, marks_total, evaluation_json, created_at
             FROM session_messages
             WHERE concept_id IS NOT NULL AND sender_role = 'user' AND chess_rating IS NOT NULL
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, String>(5)?,
            ))
        })?;
        for row in rows.flatten() {
            let (cid, rating, marks_awarded, marks_total, eval_json, created_at) = row;
            let Some(meta) = metas.get(&cid) else {
                continue;
            };
            let sig = signals.entry(cid.clone()).or_default();
            let sev = rating_severity(&rating);
            if sev >= sig.worst_severity && sev > 0 {
                sig.worst_severity = sev;
                sig.worst_rating = Some(rating.clone());
            }
            if sig
                .latest_rating_at
                .as_deref()
                .map(|prev| created_at.as_str() >= prev)
                .unwrap_or(true)
            {
                sig.latest_rating = Some(rating);
                sig.latest_rating_at = Some(created_at);
            }
            if let Some(eval_str) = eval_json {
                if let Ok(eval) = serde_json::from_str::<RatingEvaluation>(&eval_str) {
                    if eval.is_first_attempt {
                        sig.last_marks_awarded = eval.marks_awarded;
                        sig.last_marks_total = eval.marks_total;
                        sig.has_marks_record = true;
                        let q = meta.question_bank.first();
                        if let Some(q_item) = q {
                            sig.question_prompt = Some(q_item.prompt.clone());
                            let missed: Vec<WeakCriterionItem> = eval
                                .criteria
                                .iter()
                                .filter(|c| !c.cleared)
                                .filter_map(|c| {
                                    q_item.criteria.get(c.index).map(|full_text| WeakCriterionItem {
                                        index: c.index,
                                        text: full_text.clone(),
                                        cleared_later: false,
                                    })
                                })
                                .collect();
                            if !missed.is_empty() {
                                sig.missed_criteria = missed;
                            }
                        }
                    } else if !sig.missed_criteria.is_empty() {
                        // Mark any previously missed criteria that were cleared on follow-up
                        for mc in &mut sig.missed_criteria {
                            if eval.criteria.iter().any(|c| c.index == mc.index && c.cleared) {
                                mc.cleared_later = true;
                            }
                        }
                    }
                }
            } else if let (Some(a), Some(t)) = (marks_awarded, marks_total) {
                sig.last_marks_awarded = a;
                sig.last_marks_total = t;
                sig.has_marks_record = true;
            }
        }
    }

    // 3. Scan lesson_sessions state_json to catch any missed criteria even if eval_json wasn't stored
    {
        let mut stmt = conn.prepare(
            "SELECT state_json FROM lesson_sessions ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for state_str in rows.flatten() {
            let Ok(state) = serde_json::from_str::<SessionProgressState>(&state_str) else {
                continue;
            };
            for (cid, prog) in state.concepts {
                if !prog.first_attempt_done {
                    continue;
                }
                let Some(meta) = metas.get(&cid) else {
                    continue;
                };
                let sig = signals.entry(cid.clone()).or_default();
                if !sig.has_marks_record {
                    sig.last_marks_awarded = prog.first_attempt_marks;
                    sig.last_marks_total = prog.total_marks;
                    sig.has_marks_record = true;
                }
                if sig.missed_criteria.is_empty() && prog.first_attempt_marks < prog.total_marks {
                    if let Some(q_item) = meta
                        .question_bank
                        .get(prog.question_index)
                        .or_else(|| meta.question_bank.first())
                    {
                        sig.question_prompt = Some(q_item.prompt.clone());
                        let cleared: HashSet<usize> =
                            prog.cleared_criteria_indices.iter().copied().collect();
                        let missed: Vec<WeakCriterionItem> = q_item
                            .criteria
                            .iter()
                            .enumerate()
                            .filter(|(idx, _)| !cleared.contains(idx))
                            .map(|(idx, text)| WeakCriterionItem {
                                index: idx,
                                text: text.clone(),
                                cleared_later: false,
                            })
                            .collect();
                        if !missed.is_empty() {
                            sig.missed_criteria = missed;
                        }
                    }
                }
            }
        }
    }

    // 4. Scan consolidation_sessions (items_json + messages_json) — newest overrides older
    {
        let mut stmt = conn.prepare(
            "SELECT items_json, messages_json FROM consolidation_sessions ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows.flatten() {
            let (items_json, messages_json) = row;
            let items: Vec<ConsolidationItemState> =
                serde_json::from_str(&items_json).unwrap_or_default();
            let msgs: Vec<ConsolidationMessage> =
                serde_json::from_str(&messages_json).unwrap_or_default();

            for (idx, item) in items.iter().enumerate() {
                if !item.first_attempt_done {
                    continue;
                }
                if !metas.contains_key(&item.concept_id) {
                    continue;
                }
                let sig = signals.entry(item.concept_id.clone()).or_default();
                sig.last_marks_awarded = item.first_attempt_marks;
                sig.last_marks_total = item.marks;
                sig.has_marks_record = true;
                sig.question_prompt = Some(item.question_prompt.clone());

                // Inspect user messages for this item
                let item_msgs: Vec<&ConsolidationMessage> = msgs
                    .iter()
                    .filter(|m| m.item_index == idx && m.sender_role == "user")
                    .collect();

                let mut first_attempt_cleared: Option<HashSet<usize>> = None;
                for m in &item_msgs {
                    if let Some(ref rating) = m.chess_rating {
                        let sev = rating_severity(rating);
                        if sev >= sig.worst_severity && sev > 0 {
                            sig.worst_severity = sev;
                            sig.worst_rating = Some(rating.clone());
                        }
                        if sig
                            .latest_rating_at
                            .as_deref()
                            .map(|prev| m.created_at.as_str() >= prev)
                            .unwrap_or(true)
                        {
                            sig.latest_rating = Some(rating.clone());
                            sig.latest_rating_at = Some(m.created_at.clone());
                        }
                    }
                    if let Some(ref eval) = m.evaluation {
                        if eval.is_first_attempt {
                            first_attempt_cleared = Some(
                                eval.criteria
                                    .iter()
                                    .filter(|c| c.cleared)
                                    .map(|c| c.index)
                                    .collect(),
                            );
                        }
                    }
                }

                let final_cleared: HashSet<usize> = item.cleared_indices.iter().copied().collect();
                let first_cleared = first_attempt_cleared.unwrap_or_else(|| final_cleared.clone());
                let missed: Vec<WeakCriterionItem> = item
                    .criteria
                    .iter()
                    .enumerate()
                    .filter(|(c_idx, _)| !first_cleared.contains(c_idx))
                    .map(|(c_idx, text)| WeakCriterionItem {
                        index: c_idx,
                        text: text.clone(),
                        cleared_later: final_cleared.contains(&c_idx),
                    })
                    .collect();

                if !missed.is_empty() {
                    sig.missed_criteria = missed;
                } else if item.first_attempt_marks >= item.marks {
                    // Concept was aced cleanly in a newer Consolidation session
                    sig.missed_criteria.clear();
                }
            }
        }
    }

    // 5. Assemble prioritized WeakSpotItems
    let mut items: Vec<WeakSpotItem> = Vec::new();
    for (cid, meta) in metas {
        let sig = signals.remove(&cid).unwrap_or_default();
        let dropped_marks = sig.has_marks_record && sig.last_marks_awarded < sig.last_marks_total;
        let has_bad_rating = sig.worst_severity >= 14;
        let high_difficulty = meta.has_fsrs && meta.difficulty >= 6.5;
        let low_retrievability = meta.has_fsrs && meta.retrievability_pct < 75;
        let has_lapses = meta.lapses > 0;

        if !(dropped_marks
            || !sig.missed_criteria.is_empty()
            || has_bad_rating
            || has_lapses
            || high_difficulty
            || low_retrievability)
        {
            continue;
        }

        let unresolved_missed = sig
            .missed_criteria
            .iter()
            .filter(|c| !c.cleared_later)
            .count() as i64;
        let total_missed = sig.missed_criteria.len() as i64;
        let missed_marks = (sig.last_marks_total - sig.last_marks_awarded).max(0);
        let weakness_score = sig.worst_severity
            + unresolved_missed * 18
            + total_missed * 6
            + missed_marks * 10
            + meta.lapses * 15
            + if high_difficulty { 12 } else { 0 }
            + if low_retrievability {
                (100 - meta.retrievability_pct) / 4
            } else {
                0
            };

        let question_prompt = sig
            .question_prompt
            .or_else(|| meta.question_bank.first().map(|q| q.prompt.clone()))
            .unwrap_or_else(|| format!("Explain {} clearly from memory.", meta.concept_title));

        items.push(WeakSpotItem {
            concept_id: meta.concept_id,
            concept_title: meta.concept_title,
            lesson_id: meta.lesson_id,
            lesson_title: meta.lesson_title,
            course_id: meta.course_id,
            course_title: meta.course_title,
            topic_title: meta.topic_title,
            latest_rating: sig.latest_rating,
            worst_rating: sig.worst_rating,
            last_marks_awarded: sig.last_marks_awarded,
            last_marks_total: sig.last_marks_total,
            lapses: meta.lapses,
            difficulty: (meta.difficulty * 10.0).round() / 10.0,
            retrievability_pct: meta.retrievability_pct,
            last_reviewed_at: meta.last_reviewed_at,
            question_prompt,
            missed_criteria: sig.missed_criteria,
            weakness_score,
        });
    }

    items.sort_by(|a, b| {
        b.weakness_score
            .cmp(&a.weakness_score)
            .then_with(|| a.concept_title.cmp(&b.concept_title))
    });

    let total_weak_concepts = items.len();
    let total_missed_criteria = items.iter().map(|i| i.missed_criteria.len()).sum();
    let total_lapses = items.iter().map(|i| i.lapses).sum();

    Ok(WeakSpotsReport {
        total_weak_concepts,
        total_missed_criteria,
        total_lapses,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CreateConceptInput, CreateCourseInput, CreateLessonInput, CreateTopicInput};

    #[test]
    fn fsrs_scheduler_updates_memory_state_and_schedules_longer_intervals_for_easy_vs_again() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();
        let topic = db
            .create_topic(CreateTopicInput {
                course_id: course.id.clone(),
                title: "Quantum".into(),
                description: None,
            })
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: Some(topic.id.clone()),
                title: "Photoelectric Effect".into(),
                description: None,
                estimated_minutes: Some(15),
            })
            .unwrap();
        let c1 = db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Threshold Frequency".into(),
                teaching_goal: Some("Explain why red light emits no electrons".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: None,
            })
            .unwrap();
        let c2 = db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Stopping Potential".into(),
                teaching_goal: Some("Relate stopping potential to max KE".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: None,
            })
            .unwrap();

        let easy = record_concept_review(&db, &c1.id, FsrsRating::Easy).unwrap();
        let again = record_concept_review(&db, &c2.id, FsrsRating::Again).unwrap();

        assert_eq!(easy.rating, "Easy");
        assert_eq!(again.rating, "Again");
        assert!(easy.next_interval_days > again.next_interval_days);
        assert!(easy.stability > again.stability);

        let queue = get_consolidation_queue(&db).unwrap();
        assert_eq!(queue.total_tracked, 2);
        assert_eq!(queue.groups.len(), 1);
        assert_eq!(queue.groups[0].label, "A-Level Physics · Quantum");
    }

    #[tokio::test]
    async fn consolidation_sprint_generates_evaluates_updates_fsrs_and_completes() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: None,
                title: "Waves".into(),
                description: None,
                estimated_minutes: Some(10),
            })
            .unwrap();
        let c1 = db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Superposition".into(),
                teaching_goal: Some("Explain how overlapping displacements add".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: Some(
                    json!([{
                        "prompt": "When two waves overlap, how is the resultant displacement found?",
                        "marks": 2,
                        "criteria": [
                            "Resultant displacement is the vector sum of individual displacements",
                            "Occurs at the point where waves meet simultaneously"
                        ]
                    }])
                    .to_string(),
                ),
            })
            .unwrap();

        let session = start_consolidation_session(
            &db,
            StartConsolidationInput {
                concept_ids: Some(vec![c1.id.clone()]),
                max_items: Some(5),
                include_upcoming_if_none_due: Some(true),
            },
        )
        .await
        .unwrap();

        assert_eq!(session.total_items, 1);
        assert_eq!(session.messages.len(), 2);
        assert!(session.messages.iter().any(|m| m.channel == "student" && m.sender_role == "student"));
        assert!(session.messages.iter().any(|m| m.channel == "mentor" && m.sender_role == "mentor"));

        // Ask Coach Vera a question directly during Consolidation
        let after_mentor = send_consolidation_mentor_message(
            &db,
            SendConsolidationMentorMessageInput {
                session_id: session.session_id.clone(),
                user_text: "I forgot what quantities relate to superposition — can you nudge me?".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
            },
        )
        .await
        .unwrap();
        assert_eq!(
            after_mentor
                .messages
                .iter()
                .filter(|m| m.channel == "mentor")
                .count(),
            3
        );

        // Answer clearly -> earns marks, gems, and records FSRS review
        let after = submit_consolidation_answer(
            &db,
            SubmitConsolidationAnswerInput {
                session_id: session.session_id.clone(),
                user_text: "At the point where the waves meet simultaneously, the resultant displacement is the vector sum of the individual displacements.".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
                timer_gems_available: 30,
            },
        )
        .await
        .unwrap();

        let active = after.active_item.as_ref().unwrap();
        assert!(active.first_attempt_done);
        assert!(active.marks_awarded >= 1);
        assert!(active.fsrs_outcome.is_some());
        assert!(after.total_gems_earned > 0);

        // Complete the sprint
        let completed = advance_consolidation_item(&db, &session.session_id).unwrap();
        assert_eq!(completed.status, "completed");
    }

    #[tokio::test]
    async fn weak_spots_report_identifies_missed_criteria_and_bad_ratings() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: None,
                title: "Diffraction".into(),
                description: None,
                estimated_minutes: Some(15),
            })
            .unwrap();
        let c1 = db
            .create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: "Grating Equation".into(),
                teaching_goal: Some("Derive constructive maxima condition".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: Some(
                    json!([{
                        "prompt": "State the diffraction grating condition for maxima.",
                        "marks": 3,
                        "criteria": [
                            "Path difference between adjacent slits equals d sin theta",
                            "Constructive interference requires path difference equal to n lambda",
                            "n is an integer order of diffraction"
                        ]
                    }])
                    .to_string(),
                ),
            })
            .unwrap();

        let session = start_consolidation_session(
            &db,
            StartConsolidationInput {
                concept_ids: Some(vec![c1.id.clone()]),
                max_items: Some(3),
                include_upcoming_if_none_due: Some(true),
            },
        )
        .await
        .unwrap();

        // Submit an incomplete / blunder answer so criteria are missed
        let _ = submit_consolidation_answer(
            &db,
            SubmitConsolidationAnswerInput {
                session_id: session.session_id.clone(),
                user_text: "I am not sure, light just bends.".into(),
                whiteboard_png_base64: None,
                whiteboard_strokes_json: None,
                timer_gems_available: 30,
            },
        )
        .await
        .unwrap();

        let report = get_weak_spots_report(&db).unwrap();
        assert_eq!(report.total_weak_concepts, 1);
        assert!(report.total_missed_criteria >= 2);
        let item = &report.items[0];
        assert_eq!(item.concept_id, c1.id);
        assert!(item.last_marks_awarded < item.last_marks_total);
        assert!(!item.missed_criteria.is_empty());
    }
}
