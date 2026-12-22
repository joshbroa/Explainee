use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::hash::{Hash, Hasher};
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
use crate::lesson_engine::{calibrate_chess_rating, heuristic_evaluate, QuestionItem};

// ============================================================================
// PRACTICE MODE DOMAIN TYPES (v0.9.1)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeFilterTopic {
    pub id: String,
    pub title: String,
    pub eligible_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeFilterCourse {
    pub id: String,
    pub title: String,
    pub tags: Vec<String>,
    pub eligible_count: usize,
    pub topics: Vec<PracticeFilterTopic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticePaperSummary {
    pub paper_id: String,
    pub title: String,
    pub status: String,
    pub question_count: usize,
    pub target_total_seconds: i64,
    pub total_elapsed_seconds: i64,
    pub reached_overtime: bool,
    pub in_time_marks: i64,
    pub final_marks: i64,
    pub total_marks: i64,
    pub created_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticePoolSummary {
    pub total_eligible: usize,
    pub courses: Vec<PracticeFilterCourse>,
    pub available_tags: Vec<String>,
    pub recent_papers: Vec<PracticePaperSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticePoolFilter {
    pub course_id: Option<String>,
    pub topic_id: Option<String>,
    pub tag: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartPracticePaperInput {
    pub course_id: Option<String>,
    pub topic_id: Option<String>,
    pub tag: Option<String>,
    pub question_count: usize,
}

/// Persisted full question spec (includes mark-scheme criteria — kept server-side during exam).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeQuestionStored {
    pub index: usize,
    pub concept_id: String,
    pub concept_title: String,
    pub course_id: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub lesson_id: String,
    pub lesson_title: String,
    pub prompt: String,
    pub marks: i64,
    pub source_label: String,
    pub criteria: Vec<String>,
    pub estimated_seconds: i64,
}

/// Spoiler-free question view sent to the learner while taking the Practice Paper.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeQuestionPublic {
    pub index: usize,
    pub concept_id: String,
    pub concept_title: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub lesson_title: String,
    pub prompt: String,
    pub marks: i64,
    pub source_label: String,
    pub estimated_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticePaperSessionView {
    pub paper_id: String,
    pub title: String,
    pub status: String,
    pub target_total_seconds: i64,
    pub total_marks: i64,
    pub questions: Vec<PracticeQuestionPublic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeAnswerSubmission {
    pub question_index: usize,
    pub elapsed_seconds: i64,
    pub snapshot_text: String,
    pub snapshot_whiteboard_png_base64: Option<String>,
    pub snapshot_whiteboard_strokes_json: Option<String>,
    pub final_text: String,
    pub final_whiteboard_png_base64: Option<String>,
    pub final_whiteboard_strokes_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitPracticePaperInput {
    pub paper_id: String,
    pub total_elapsed_seconds: i64,
    pub reached_overtime: bool,
    pub answers: Vec<PracticeAnswerSubmission>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlindGradeOutcome {
    pub marks_awarded: i64,
    pub marks_total: i64,
    pub chess_rating: String,
    pub cleared_indices: Vec<usize>,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeQuestionReview {
    pub index: usize,
    pub concept_id: String,
    pub concept_title: String,
    pub course_title: String,
    pub topic_title: Option<String>,
    pub lesson_title: String,
    pub prompt: String,
    pub marks: i64,
    pub source_label: String,
    pub criteria: Vec<String>,
    pub estimated_seconds: i64,
    pub actual_seconds: i64,
    pub snapshot_text: String,
    pub snapshot_whiteboard_data_url: Option<String>,
    pub final_text: String,
    pub final_whiteboard_data_url: Option<String>,
    pub edited_in_overtime: bool,
    pub graded_blind_twice: bool,
    pub in_time_grade: BlindGradeOutcome,
    pub final_grade: BlindGradeOutcome,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeReviewSynthesis {
    pub headline: String,
    pub pacing_diagnosis: String,
    pub knowledge_gaps: Vec<String>,
    pub strengths: Vec<String>,
    pub next_steps: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticePaperReviewView {
    pub paper_id: String,
    pub title: String,
    pub completed_at: String,
    pub target_total_seconds: i64,
    pub total_elapsed_seconds: i64,
    pub reached_overtime: bool,
    pub in_time_marks: i64,
    pub final_marks: i64,
    pub total_marks: i64,
    pub questions: Vec<PracticeQuestionReview>,
    pub synthesis: PracticeReviewSynthesis,
}

// ============================================================================
// INTERNAL POOL QUERY & HELPERS
// ============================================================================

struct CandidateConcept {
    concept_id: String,
    concept_title: String,
    teaching_goal: String,
    course_id: String,
    course_title: String,
    course_tags: Vec<String>,
    topic_id: Option<String>,
    topic_title: Option<String>,
    lesson_id: String,
    lesson_title: String,
    lesson_tags: Vec<String>,
    question_bank: Vec<QuestionItem>,
}

fn parse_tags_json(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

fn load_candidate_concepts(db: &Database) -> AppResult<Vec<CandidateConcept>> {
    let conn = db.lock_conn()?;
    let mut stmt = conn.prepare(
        "SELECT k.id, k.title, k.teaching_goal, k.question_bank_json,
                l.id, l.title, l.tags_json, l.topic_id,
                COALESCE(t.title, ''),
                c.id, c.title, c.tags_json
         FROM concepts k
         JOIN lessons l ON l.id = k.lesson_id
         JOIN courses c ON c.id = l.course_id
         LEFT JOIN topics t ON t.id = l.topic_id
         ORDER BY c.sort_order ASC, l.sort_order ASC, k.sort_order ASC",
    )?;

    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, Option<String>>(7)?,
            r.get::<_, String>(8)?,
            r.get::<_, String>(9)?,
            r.get::<_, String>(10)?,
            r.get::<_, String>(11)?,
        ))
    })?;

    let mut out = Vec::new();
    for row in rows.flatten() {
        let (
            concept_id,
            concept_title,
            teaching_goal,
            qbank_json,
            lesson_id,
            lesson_title,
            lesson_tags_json,
            topic_id,
            topic_title_raw,
            course_id,
            course_title,
            course_tags_json,
        ) = row;
        let question_bank: Vec<QuestionItem> =
            serde_json::from_str(&qbank_json).unwrap_or_default();
        out.push(CandidateConcept {
            concept_id,
            concept_title,
            teaching_goal,
            course_id,
            course_title,
            course_tags: parse_tags_json(&course_tags_json),
            topic_id,
            topic_title: if topic_title_raw.is_empty() {
                None
            } else {
                Some(topic_title_raw)
            },
            lesson_id,
            lesson_title,
            lesson_tags: parse_tags_json(&lesson_tags_json),
            question_bank,
        });
    }
    Ok(out)
}

fn matches_filter(c: &CandidateConcept, filter: &PracticePoolFilter) -> bool {
    if let Some(ref cid) = filter.course_id {
        if !cid.trim().is_empty() && &c.course_id != cid {
            return false;
        }
    }
    if let Some(ref tid) = filter.topic_id {
        if !tid.trim().is_empty() && c.topic_id.as_deref() != Some(tid.as_str()) {
            return false;
        }
    }
    if let Some(ref tag) = filter.tag {
        let tq = tag.trim().to_lowercase();
        if !tq.is_empty() {
            let hit = c.course_tags.iter().any(|t| t.to_lowercase() == tq)
                || c.lesson_tags.iter().any(|t| t.to_lowercase() == tq);
            if !hit {
                return false;
            }
        }
    }
    true
}

pub fn get_practice_pool_summary(
    db: &Database,
    filter: Option<PracticePoolFilter>,
) -> AppResult<PracticePoolSummary> {
    let candidates = load_candidate_concepts(db)?;
    let active_filter = filter.unwrap_or(PracticePoolFilter {
        course_id: None,
        topic_id: None,
        tag: None,
    });

    let mut available_tags: BTreeSet<String> = BTreeSet::new();
    let mut course_map: BTreeMap<String, PracticeFilterCourse> = BTreeMap::new();
    let mut topic_counts: BTreeMap<(String, String), (String, usize)> = BTreeMap::new();

    for c in &candidates {
        for t in &c.course_tags {
            available_tags.insert(t.clone());
        }
        for t in &c.lesson_tags {
            available_tags.insert(t.clone());
        }

        let entry = course_map
            .entry(c.course_id.clone())
            .or_insert_with(|| PracticeFilterCourse {
                id: c.course_id.clone(),
                title: c.course_title.clone(),
                tags: c.course_tags.clone(),
                eligible_count: 0,
                topics: vec![],
            });
        entry.eligible_count += 1;

        if let (Some(ref tid), Some(ref ttitle)) = (&c.topic_id, &c.topic_title) {
            let t_entry = topic_counts
                .entry((c.course_id.clone(), tid.clone()))
                .or_insert_with(|| (ttitle.clone(), 0));
            t_entry.1 += 1;
        }
    }

    for ((cid, tid), (ttitle, count)) in topic_counts {
        if let Some(course) = course_map.get_mut(&cid) {
            course.topics.push(PracticeFilterTopic {
                id: tid,
                title: ttitle,
                eligible_count: count,
            });
        }
    }

    let total_eligible = candidates
        .iter()
        .filter(|c| matches_filter(c, &active_filter))
        .count();

    let recent_papers = list_recent_practice_papers(db, 12)?;

    Ok(PracticePoolSummary {
        total_eligible,
        courses: course_map.into_values().collect(),
        available_tags: available_tags.into_iter().collect(),
        recent_papers,
    })
}

pub fn list_recent_practice_papers(
    db: &Database,
    limit: usize,
) -> AppResult<Vec<PracticePaperSummary>> {
    let conn = db.lock_conn()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, status, target_total_seconds, total_elapsed_seconds,
                reached_overtime, questions_json, in_time_marks, final_marks, total_marks,
                created_at, completed_at
         FROM practice_papers
         WHERE status = 'completed'
         ORDER BY created_at DESC
         LIMIT ?1",
    )?;

    let rows = stmt.query_map(params![limit as i64], |r| {
        let q_json: String = r.get(6)?;
        let q_count = serde_json::from_str::<Vec<PracticeQuestionStored>>(&q_json)
            .map(|v| v.len())
            .unwrap_or(0);
        let overtime_int: i64 = r.get(5)?;
        Ok(PracticePaperSummary {
            paper_id: r.get(0)?,
            title: r.get(1)?,
            status: r.get(2)?,
            question_count: q_count,
            target_total_seconds: r.get(3)?,
            total_elapsed_seconds: r.get(4)?,
            reached_overtime: overtime_int != 0,
            in_time_marks: r.get(7)?,
            final_marks: r.get(8)?,
            total_marks: r.get(9)?,
            created_at: r.get(10)?,
            completed_at: r.get(11)?,
        })
    })?;

    Ok(rows.flatten().collect())
}

// ============================================================================
// HEURISTIC + AI TIME ESTIMATOR (WITH ANTI-HALLUCINATION GUARDRAILS)
// ============================================================================

fn fallback_estimate_seconds(prompt: &str, marks: i64, criteria_count: usize) -> i64 {
    let lower = prompt.to_lowercase();
    let per_mark = if lower.contains("derive")
        || lower.contains("prove")
        || lower.contains("sketch")
        || lower.contains("graph")
        || lower.contains("calculate")
    {
        85
    } else if lower.contains("compare")
        || lower.contains("evaluate")
        || lower.contains("explain")
        || lower.contains("describe")
    {
        65
    } else {
        50
    };
    let effective_marks = marks.max(criteria_count as i64).max(1);
    (effective_marks * per_mark).clamp(45, 600)
}

async fn estimate_question_times(
    db: &Database,
    questions: &mut [PracticeQuestionStored],
) {
    // Seed with clean heuristic defaults first
    for q in questions.iter_mut() {
        q.estimated_seconds = fallback_estimate_seconds(&q.prompt, q.marks, q.criteria.len());
    }

    let Ok(bootstrap) = db.get_bootstrap_state() else {
        return;
    };
    if bootstrap.settings.ai_provider_id == "mock_demo" {
        return;
    }

    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider = resolve_provider(&bootstrap.settings.ai_provider_id, &cfg);

    let items_payload: Vec<Value> = questions
        .iter()
        .map(|q| {
            json!({
                "index": q.index,
                "marks": q.marks,
                "prompt": q.prompt,
                "criteriaCount": q.criteria.len(),
            })
        })
        .collect();

    let system_prompt = "You are an experienced exam invigilator estimating realistic target exam completion times in seconds for each question. Return STRICT JSON only: {\"estimates\":[{\"index\":0,\"estimatedSeconds\":120}]}. Consider reading, thinking, algebra/diagrams, and writing clearly. Each question must be between 45 and 600 seconds.";
    let user_prompt = format!(
        "Estimate target seconds for each question below:\n{}",
        serde_json::to_string_pretty(&items_payload).unwrap_or_default()
    );

    let req = LlmRequest {
        system_prompt: system_prompt.into(),
        messages: vec![LlmMessage {
            role: "user".into(),
            content: user_prompt,
            image_paths: vec![],
        }],
        json_schema: Some(json!({
            "type": "object",
            "required": ["estimates"],
            "properties": {
                "estimates": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["index", "estimatedSeconds"],
                        "properties": {
                            "index": { "type": "integer" },
                            "estimatedSeconds": { "type": "integer" }
                        }
                    }
                }
            }
        })),
        session_id: None,
        mcp_config_json: None,
        max_tokens: Some(400),
    };

    if let Ok(resp) = provider.complete(req).await {
        let parsed = resp
            .parsed_json
            .or_else(|| extract_json_object(&resp.text));
        if let Some(parsed) = parsed {
            if let Some(arr) = parsed.get("estimates").and_then(|v| v.as_array()) {
                for entry in arr {
                    let Some(idx) = entry.get("index").and_then(|v| v.as_u64()) else {
                        continue;
                    };
                    let Some(secs) = entry.get("estimatedSeconds").and_then(|v| v.as_i64()) else {
                        continue;
                    };
                    if let Some(q) = questions.get_mut(idx as usize) {
                        q.estimated_seconds = secs.clamp(45, 600);
                    }
                }
            }
        }
    }
}

fn extract_json_object(raw: &str) -> Option<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(raw.trim()) {
        if v.is_object() {
            return Some(v);
        }
    }
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&raw[start..=end]).ok()
}

// ============================================================================
// START PRACTICE PAPER
// ============================================================================

pub async fn start_practice_paper(
    db: &Database,
    input: StartPracticePaperInput,
) -> AppResult<PracticePaperSessionView> {
    let filter = PracticePoolFilter {
        course_id: input.course_id.clone(),
        topic_id: input.topic_id.clone(),
        tag: input.tag.clone(),
    };
    let all_candidates = load_candidate_concepts(db)?;
    let mut matching: Vec<CandidateConcept> = all_candidates
        .into_iter()
        .filter(|c| matches_filter(c, &filter))
        .collect();

    if matching.is_empty() {
        return Err(AppError::Validation(
            "No concepts match the selected filter. Create or import lessons first.".into(),
        ));
    }

    // Deterministic-yet-varied shuffle seeded by current timestamp nanoseconds so repeated papers vary
    let seed = Utc::now().timestamp_nanos_opt().unwrap_or(1) as u64;
    let mut rng_state = seed ^ 0x9E37_79B9_7F4A_7C15;
    for i in (1..matching.len()).rev() {
        rng_state = rng_state.wrapping_mul(6364136223846793005).wrapping_add(1);
        let j = (rng_state as usize) % (i + 1);
        matching.swap(i, j);
    }

    let count = input.question_count.clamp(1, 15).min(matching.len());
    let selected = &matching[..count];

    let mut questions: Vec<PracticeQuestionStored> = Vec::with_capacity(count);
    for (idx, c) in selected.iter().enumerate() {
        let q_item = c.question_bank.first().cloned().unwrap_or_else(|| {
            let goal = if c.teaching_goal.trim().is_empty() {
                format!("Explain the core mechanism and key conditions of {}.", c.concept_title)
            } else {
                c.teaching_goal.clone()
            };
            QuestionItem {
                prompt: format!(
                    "Explain {} clearly, including the governing principle and key condition.",
                    c.concept_title
                ),
                marks: 3,
                source_label: Some("Practice Question".into()),
                criteria: vec![
                    format!("Accurately defines or states the principle behind {}", c.concept_title),
                    format!("Explains the causal mechanism ({})", goal),
                    "States the boundary condition, formula relationship, or physical consequence".into(),
                ],
            }
        });

        let marks = q_item.marks.max(q_item.criteria.len() as i64).max(1);
        let criteria = if q_item.criteria.is_empty() {
            vec![format!("Explains {} accurately and concisely", c.concept_title)]
        } else {
            q_item.criteria
        };

        questions.push(PracticeQuestionStored {
            index: idx,
            concept_id: c.concept_id.clone(),
            concept_title: c.concept_title.clone(),
            course_id: c.course_id.clone(),
            course_title: c.course_title.clone(),
            topic_title: c.topic_title.clone(),
            lesson_id: c.lesson_id.clone(),
            lesson_title: c.lesson_title.clone(),
            prompt: q_item.prompt,
            marks,
            source_label: q_item
                .source_label
                .unwrap_or_else(|| format!("{} · {} marks", c.lesson_title, marks)),
            criteria,
            estimated_seconds: 120,
        });
    }

    // Run Time-Estimator Agent with strict 45s–600s guardrails
    estimate_question_times(db, &mut questions).await;

    let target_total_seconds: i64 = questions.iter().map(|q| q.estimated_seconds).sum();
    let total_marks: i64 = questions.iter().map(|q| q.marks).sum();

    let paper_title = if let Some(ref tag) = input.tag.as_deref().filter(|s| !s.trim().is_empty()) {
        format!("Practice Paper · #{tag} ({count} Q)")
    } else if let Some(first) = selected.first() {
        if input.topic_id.as_deref().is_some_and(|s| !s.is_empty()) {
            format!(
                "Practice Paper · {} ({count} Q)",
                first.topic_title.as_deref().unwrap_or(&first.course_title)
            )
        } else if input.course_id.as_deref().is_some_and(|s| !s.is_empty()) {
            format!("Practice Paper · {} ({count} Q)", first.course_title)
        } else {
            format!("Mixed Practice Paper ({count} Q)")
        }
    } else {
        format!("Practice Paper ({count} Q)")
    };

    let paper_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let questions_json = serde_json::to_string(&questions)?;

    {
        let conn = db.lock_conn()?;
        conn.execute(
            "INSERT INTO practice_papers (
                id, title, filter_course_id, filter_topic_id, filter_tag,
                status, target_total_seconds, total_elapsed_seconds, reached_overtime,
                questions_json, total_marks, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'in_progress', ?6, 0, 0, ?7, ?8, ?9)",
            params![
                paper_id,
                paper_title,
                input.course_id,
                input.topic_id,
                input.tag,
                target_total_seconds,
                questions_json,
                total_marks,
                now,
            ],
        )?;
    }

    let public_questions = questions
        .into_iter()
        .map(|q| PracticeQuestionPublic {
            index: q.index,
            concept_id: q.concept_id,
            concept_title: q.concept_title,
            course_title: q.course_title,
            topic_title: q.topic_title,
            lesson_title: q.lesson_title,
            prompt: q.prompt,
            marks: q.marks,
            source_label: q.source_label,
            estimated_seconds: q.estimated_seconds,
        })
        .collect();

    Ok(PracticePaperSessionView {
        paper_id,
        title: paper_title,
        status: "in_progress".into(),
        target_total_seconds,
        total_marks,
        questions: public_questions,
    })
}

// ============================================================================
// BLIND DUAL-GRADING + FINAL REVIEW AGENT
// ============================================================================

fn answer_content_hash(text: &str, strokes_json: Option<&str>) -> u64 {
    let mut h = DefaultHasher::new();
    text.trim().hash(&mut h);
    strokes_json.unwrap_or("").trim().hash(&mut h);
    h.finish()
}

fn is_answer_blank(text: &str, strokes_json: Option<&str>, png_b64: Option<&str>) -> bool {
    let text_empty = text.trim().is_empty();
    let strokes_empty = strokes_json
        .map(|s| {
            let t = s.trim();
            t.is_empty() || t == "[]"
        })
        .unwrap_or(true);
    let png_empty = png_b64.map(|s| s.trim().is_empty()).unwrap_or(true);
    text_empty && strokes_empty && png_empty
}

fn blank_grade(marks_total: i64, is_cutoff_snapshot: bool) -> BlindGradeOutcome {
    BlindGradeOutcome {
        marks_awarded: 0,
        marks_total,
        chess_rating: "blunder".into(),
        cleared_indices: vec![],
        rationale: if is_cutoff_snapshot {
            "Not yet started when the target timer reached 0:00.".into()
        } else {
            "No answer submitted for this question.".into()
        },
    }
}

fn save_temp_practice_png(
    db: &Database,
    paper_id: &str,
    tag: &str,
    png_b64: &str,
) -> Option<(PathBuf, String)> {
    let cleaned = png_b64
        .split_once("base64,")
        .map(|(_, rhs)| rhs)
        .unwrap_or(png_b64)
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .ok()?;
    let dir = db.app_data_dir().join("whiteboards");
    std::fs::create_dir_all(&dir).ok()?;
    let filename = format!("practice_{paper_id}_{tag}.png");
    let full = dir.join(&filename);
    std::fs::write(&full, &bytes).ok()?;
    let data_url = format!("data:image/png;base64,{cleaned}");
    Some((full, data_url))
}

fn heuristic_blind_grade(
    question: &PracticeQuestionStored,
    answer_text: &str,
    has_whiteboard: bool,
    is_cutoff_snapshot: bool,
) -> BlindGradeOutcome {
    let empty = HashSet::new();
    let (cleared, concise, misconception, _suggested, rationale) =
        heuristic_evaluate(answer_text, &question.criteria, &empty, has_whiteboard);
    let max_idx = question.criteria.len().max(1);
    let ratio = (cleared.len() as f64) / (max_idx as f64);
    let marks_awarded = ((ratio * (question.marks as f64)).round() as i64).clamp(0, question.marks);
    let word_count = answer_text.split_whitespace().count();
    let rating = calibrate_chess_rating(
        None,
        marks_awarded,
        question.marks,
        cleared.len(),
        true,
        false,
        concise,
        word_count,
        misconception,
    );
    let final_rationale = if is_cutoff_snapshot && marks_awarded < question.marks {
        format!(
            "0:00 snapshot earned {marks_awarded}/{} partial marks before overtime.",
            question.marks
        )
    } else {
        rationale
    };
    BlindGradeOutcome {
        marks_awarded,
        marks_total: question.marks,
        chess_rating: rating.into(),
        cleared_indices: cleared,
        rationale: final_rationale,
    }
}

async fn grade_single_blind(
    db: &Database,
    question: &PracticeQuestionStored,
    answer_text: &str,
    image_path: Option<PathBuf>,
    has_whiteboard: bool,
    is_cutoff_snapshot: bool,
) -> BlindGradeOutcome {
    let Ok(bootstrap) = db.get_bootstrap_state() else {
        return heuristic_blind_grade(question, answer_text, has_whiteboard, is_cutoff_snapshot);
    };

    if bootstrap.settings.ai_provider_id == "mock_demo" {
        return heuristic_blind_grade(question, answer_text, has_whiteboard, is_cutoff_snapshot);
    }

    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider = resolve_provider(&bootstrap.settings.ai_provider_id, &cfg);

    let cutoff_clause = if is_cutoff_snapshot {
        "IMPORTANT CONTEXT: This answer was captured mid-work as an exam 'pens down' snapshot when the target clock hit 0:00. Award partial/method marks fairly for every mark-scheme criterion already demonstrated in text or on the whiteboard; do NOT penalize unfinished sentences beyond the criteria actually missing."
    } else {
        "Grade this submitted exam answer strictly and fairly against every mark-scheme criterion."
    };

    let criteria_lines = question
        .criteria
        .iter()
        .enumerate()
        .map(|(i, c)| format!("{i}: {c}"))
        .collect::<Vec<_>>()
        .join("\n");

    let system_prompt = format!(
        "You are an independent, blind exam marker. {cutoff_clause}\n\
         Return STRICT JSON only:\n\
         {{\"clearedIndices\":[0,1],\"concise\":true,\"rationale\":\"1-2 sentence grading justification\"}}\n\
         Only include criterion indices genuinely demonstrated by the learner's text or whiteboard."
    );

    let user_prompt = format!(
        "Question ({marks} marks): {prompt}\n\nMark-scheme criteria (0-indexed):\n{criteria_lines}\n\nLearner Answer:\n{answer}",
        marks = question.marks,
        prompt = question.prompt,
        answer = if answer_text.trim().is_empty() {
            "[See attached whiteboard diagram/working]"
        } else {
            answer_text
        }
    );

    let req = LlmRequest {
        system_prompt,
        messages: vec![LlmMessage {
            role: "user".into(),
            content: user_prompt,
            image_paths: image_path.into_iter().collect(),
        }],
        json_schema: Some(json!({
            "type": "object",
            "required": ["clearedIndices", "concise", "rationale"],
            "properties": {
                "clearedIndices": { "type": "array", "items": { "type": "integer" } },
                "concise": { "type": "boolean" },
                "rationale": { "type": "string" }
            }
        })),
        session_id: None,
        mcp_config_json: None,
        max_tokens: Some(450),
    };

    if let Ok(resp) = provider.complete(req).await {
        let parsed = resp
            .parsed_json
            .or_else(|| extract_json_object(&resp.text));
        if let Some(v) = parsed {
            let max_idx = question.criteria.len();
            let mut cleared: Vec<usize> = v
                .get("clearedIndices")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_u64().map(|n| n as usize))
                        .filter(|&i| i < max_idx)
                        .collect()
                })
                .unwrap_or_default();
            cleared.sort_unstable();
            cleared.dedup();

            let concise = v.get("concise").and_then(|b| b.as_bool()).unwrap_or(true);
            let rationale = v
                .get("rationale")
                .and_then(|s| s.as_str())
                .unwrap_or("Graded against mark scheme.")
                .trim()
                .to_string();

            let ratio = if max_idx == 0 {
                0.0
            } else {
                (cleared.len() as f64) / (max_idx as f64)
            };
            let marks_awarded = ((ratio * (question.marks as f64)).round() as i64)
                .clamp(0, question.marks);
            let word_count = answer_text.split_whitespace().count();
            let rating = calibrate_chess_rating(
                None,
                marks_awarded,
                question.marks,
                cleared.len(),
                true,
                false,
                concise,
                word_count,
                false,
            );

            return BlindGradeOutcome {
                marks_awarded,
                marks_total: question.marks,
                chess_rating: rating.into(),
                cleared_indices: cleared,
                rationale,
            };
        }
    }

    // Fallback to deterministic heuristic if provider fails
    heuristic_blind_grade(question, answer_text, has_whiteboard, is_cutoff_snapshot)
}

fn fallback_synthesis(
    target_total_seconds: i64,
    total_elapsed_seconds: i64,
    reached_overtime: bool,
    in_time_marks: i64,
    final_marks: i64,
    total_marks: i64,
    questions: &[PracticeQuestionReview],
) -> PracticeReviewSynthesis {
    let overtime_gain = (final_marks - in_time_marks).max(0);
    let in_time_pct = if total_marks > 0 {
        (in_time_marks * 100) / total_marks
    } else {
        0
    };
    let final_pct = if total_marks > 0 {
        (final_marks * 100) / total_marks
    } else {
        0
    };

    let headline = if reached_overtime && overtime_gain > 0 {
        format!(
            "Stronger understanding than exam speed: {in_time_marks}/{total_marks} ({in_time_pct}%) in time -> {final_marks}/{total_marks} ({final_pct}%) with overtime (+{overtime_gain} marks)."
        )
    } else if !reached_overtime {
        format!(
            "Finished within target time: {final_marks}/{total_marks} ({final_pct}%) in {}m {}s vs {}m {}s target.",
            total_elapsed_seconds / 60,
            total_elapsed_seconds % 60,
            target_total_seconds / 60,
            target_total_seconds % 60
        )
    } else {
        format!(
            "Completed paper: {in_time_marks}/{total_marks} ({in_time_pct}%) at target, {final_marks}/{total_marks} ({final_pct}%) final."
        )
    };

    // Find biggest time sink
    let biggest_sink = questions
        .iter()
        .max_by_key(|q| q.actual_seconds - q.estimated_seconds);
    let pacing_diagnosis = if let Some(sink) = biggest_sink {
        let delta = sink.actual_seconds - sink.estimated_seconds;
        if delta > 20 {
            format!(
                "Q{} ({}) took {}s vs a {}s target (+{}s over pace), which had the largest impact on your overall paper budget.",
                sink.index + 1,
                sink.concept_title,
                sink.actual_seconds,
                sink.estimated_seconds,
                delta
            )
        } else {
            "Your time allocation stayed well balanced relative to each question's target pace.".into()
        }
    } else {
        "No pacing issues recorded.".into()
    };

    let knowledge_gaps: Vec<String> = questions
        .iter()
        .filter(|q| q.final_grade.marks_awarded < q.marks)
        .map(|q| {
            format!(
                "Q{} {} ({}/{} final): missed {} mark-scheme point(s).",
                q.index + 1,
                q.concept_title,
                q.final_grade.marks_awarded,
                q.marks,
                q.criteria
                    .len()
                    .saturating_sub(q.final_grade.cleared_indices.len())
            )
        })
        .collect();

    let strengths: Vec<String> = questions
        .iter()
        .filter(|q| q.in_time_grade.marks_awarded >= q.marks)
        .map(|q| {
            format!(
                "Q{} {} — full {}/{} marks secured within target time ({}s).",
                q.index + 1,
                q.concept_title,
                q.marks,
                q.marks,
                q.actual_seconds
            )
        })
        .collect();

    let next_steps = if !knowledge_gaps.is_empty() {
        "Drill the concepts with missed final marks first in Consolidation, then re-test under a fresh Practice Paper to close the speed gap.".into()
    } else if overtime_gain > 0 {
        "Your conceptual understanding is solid (full marks with time) — practice concise mark-scheme phrasing to capture those overtime marks before 0:00.".into()
    } else {
        "Excellent exam execution under time pressure — try widening your filter or tackling harder topics next.".into()
    };

    PracticeReviewSynthesis {
        headline,
        pacing_diagnosis,
        knowledge_gaps,
        strengths,
        next_steps,
    }
}

async fn synthesize_practice_review(
    db: &Database,
    target_total_seconds: i64,
    total_elapsed_seconds: i64,
    reached_overtime: bool,
    in_time_marks: i64,
    final_marks: i64,
    total_marks: i64,
    questions: &[PracticeQuestionReview],
) -> PracticeReviewSynthesis {
    let fallback = fallback_synthesis(
        target_total_seconds,
        total_elapsed_seconds,
        reached_overtime,
        in_time_marks,
        final_marks,
        total_marks,
        questions,
    );

    let Ok(bootstrap) = db.get_bootstrap_state() else {
        return fallback;
    };
    if bootstrap.settings.ai_provider_id == "mock_demo" {
        return fallback;
    }

    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider = resolve_provider(&bootstrap.settings.ai_provider_id, &cfg);

    let summary_rows: Vec<Value> = questions
        .iter()
        .map(|q| {
            json!({
                "q": q.index + 1,
                "concept": q.concept_title,
                "marks": q.marks,
                "targetSeconds": q.estimated_seconds,
                "actualSeconds": q.actual_seconds,
                "editedInOvertime": q.edited_in_overtime,
                "inTimeMarks": q.in_time_grade.marks_awarded,
                "finalMarks": q.final_grade.marks_awarded,
                "inTimeRationale": q.in_time_grade.rationale,
                "finalRationale": q.final_grade.rationale,
            })
        })
        .collect();

    let system_prompt = "You are an insightful exam performance coach reviewing a student's Practice Paper where blind graders marked both their 0:00 in-time snapshot and their final overtime submission. Separate pacing/speed issues from true knowledge gaps. Return STRICT JSON only: {\"headline\":\"...\",\"pacingDiagnosis\":\"...\",\"knowledgeGaps\":[\"...\"],\"strengths\":[\"...\"],\"nextSteps\":\"...\"}";
    let user_prompt = format!(
        "Target seconds: {target_total_seconds}, Actual seconds: {total_elapsed_seconds}, Reached overtime: {reached_overtime}\nIn-time score: {in_time_marks}/{total_marks}, Final score: {final_marks}/{total_marks}\nQuestions:\n{}",
        serde_json::to_string_pretty(&summary_rows).unwrap_or_default()
    );

    let req = LlmRequest {
        system_prompt: system_prompt.into(),
        messages: vec![LlmMessage {
            role: "user".into(),
            content: user_prompt,
            image_paths: vec![],
        }],
        json_schema: Some(json!({
            "type": "object",
            "required": ["headline", "pacingDiagnosis", "knowledgeGaps", "strengths", "nextSteps"],
            "properties": {
                "headline": { "type": "string" },
                "pacingDiagnosis": { "type": "string" },
                "knowledgeGaps": { "type": "array", "items": { "type": "string" } },
                "strengths": { "type": "array", "items": { "type": "string" } },
                "nextSteps": { "type": "string" }
            }
        })),
        session_id: None,
        mcp_config_json: None,
        max_tokens: Some(650),
    };

    if let Ok(resp) = provider.complete(req).await {
        let parsed = resp
            .parsed_json
            .or_else(|| extract_json_object(&resp.text));
        if let Some(v) = parsed {
            let headline = v
                .get("headline")
                .and_then(|s| s.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback.headline);
            let pacing_diagnosis = v
                .get("pacingDiagnosis")
                .and_then(|s| s.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback.pacing_diagnosis);
            let knowledge_gaps = v
                .get("knowledgeGaps")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or(fallback.knowledge_gaps);
            let strengths = v
                .get("strengths")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or(fallback.strengths);
            let next_steps = v
                .get("nextSteps")
                .and_then(|s| s.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback.next_steps);

            return PracticeReviewSynthesis {
                headline,
                pacing_diagnosis,
                knowledge_gaps,
                strengths,
                next_steps,
            };
        }
    }

    fallback
}

pub async fn submit_practice_paper(
    db: &Database,
    input: SubmitPracticePaperInput,
) -> AppResult<PracticePaperReviewView> {
    let (title, target_total_seconds, questions_json): (String, i64, String) = {
        let conn = db.lock_conn()?;
        conn.query_row(
            "SELECT title, target_total_seconds, questions_json FROM practice_papers WHERE id = ?1",
            params![input.paper_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::Validation(format!("Practice paper '{}' not found", input.paper_id)))?
    };

    let questions: Vec<PracticeQuestionStored> = serde_json::from_str(&questions_json)?;
    let mut reviewed: Vec<PracticeQuestionReview> = Vec::with_capacity(questions.len());

    for q in &questions {
        let sub = input
            .answers
            .iter()
            .find(|a| a.question_index == q.index)
            .cloned()
            .unwrap_or(PracticeAnswerSubmission {
                question_index: q.index,
                elapsed_seconds: 0,
                snapshot_text: String::new(),
                snapshot_whiteboard_png_base64: None,
                snapshot_whiteboard_strokes_json: None,
                final_text: String::new(),
                final_whiteboard_png_base64: None,
                final_whiteboard_strokes_json: None,
            });

        let final_blank = is_answer_blank(
            &sub.final_text,
            sub.final_whiteboard_strokes_json.as_deref(),
            sub.final_whiteboard_png_base64.as_deref(),
        );
        let snap_blank = if input.reached_overtime {
            is_answer_blank(
                &sub.snapshot_text,
                sub.snapshot_whiteboard_strokes_json.as_deref(),
                sub.snapshot_whiteboard_png_base64.as_deref(),
            )
        } else {
            final_blank
        };

        let snap_hash = answer_content_hash(
            &sub.snapshot_text,
            sub.snapshot_whiteboard_strokes_json.as_deref(),
        );
        let final_hash = answer_content_hash(
            &sub.final_text,
            sub.final_whiteboard_strokes_json.as_deref(),
        );
        let edited_in_overtime = input.reached_overtime && (snap_hash != final_hash);

        let final_img = sub
            .final_whiteboard_png_base64
            .as_deref()
            .and_then(|b64| save_temp_practice_png(db, &input.paper_id, &format!("q{}_final", q.index), b64));
        let final_data_url = final_img.as_ref().map(|(_, u)| u.clone());

        let snap_img = if input.reached_overtime && edited_in_overtime {
            sub.snapshot_whiteboard_png_base64
                .as_deref()
                .and_then(|b64| save_temp_practice_png(db, &input.paper_id, &format!("q{}_snap", q.index), b64))
        } else {
            final_img.clone()
        };
        let snap_data_url = snap_img.as_ref().map(|(_, u)| u.clone());

        let (in_time_grade, final_grade, graded_blind_twice) = if !input.reached_overtime {
            // Finished before 0:00 -> grade once cleanly
            let grade = if final_blank {
                blank_grade(q.marks, false)
            } else {
                grade_single_blind(
                    db,
                    q,
                    &sub.final_text,
                    final_img.as_ref().map(|(p, _)| p.clone()),
                    final_img.is_some(),
                    false,
                )
                .await
            };
            (grade.clone(), grade, false)
        } else if !edited_in_overtime {
            // Reached overtime, but this specific question wasn't changed after 0:00 -> grade once (zero contradiction!)
            let grade = if final_blank {
                blank_grade(q.marks, true)
            } else {
                grade_single_blind(
                    db,
                    q,
                    &sub.final_text,
                    final_img.as_ref().map(|(p, _)| p.clone()),
                    final_img.is_some(),
                    false,
                )
                .await
            };
            (grade.clone(), grade, false)
        } else if snap_blank {
            // Blank at 0:00, answered during overtime -> 0/M snapshot + blind grade final
            let snap_g = blank_grade(q.marks, true);
            let final_g = if final_blank {
                blank_grade(q.marks, false)
            } else {
                grade_single_blind(
                    db,
                    q,
                    &sub.final_text,
                    final_img.as_ref().map(|(p, _)| p.clone()),
                    final_img.is_some(),
                    false,
                )
                .await
            };
            (snap_g, final_g, false)
        } else {
            // Non-empty at 0:00 AND edited in overtime -> TWO COMPLETELY BLIND GRADERS (Grader A & Grader B)!
            let snap_g = grade_single_blind(
                db,
                q,
                &sub.snapshot_text,
                snap_img.as_ref().map(|(p, _)| p.clone()),
                snap_img.is_some(),
                true,
            )
            .await;

            let final_g = if final_blank {
                blank_grade(q.marks, false)
            } else {
                grade_single_blind(
                    db,
                    q,
                    &sub.final_text,
                    final_img.as_ref().map(|(p, _)| p.clone()),
                    final_img.is_some(),
                    false,
                )
                .await
            };
            (snap_g, final_g, true)
        };

        reviewed.push(PracticeQuestionReview {
            index: q.index,
            concept_id: q.concept_id.clone(),
            concept_title: q.concept_title.clone(),
            course_title: q.course_title.clone(),
            topic_title: q.topic_title.clone(),
            lesson_title: q.lesson_title.clone(),
            prompt: q.prompt.clone(),
            marks: q.marks,
            source_label: q.source_label.clone(),
            criteria: q.criteria.clone(),
            estimated_seconds: q.estimated_seconds,
            actual_seconds: sub.elapsed_seconds.max(0),
            snapshot_text: if input.reached_overtime {
                sub.snapshot_text
            } else {
                sub.final_text.clone()
            },
            snapshot_whiteboard_data_url: snap_data_url,
            final_text: sub.final_text,
            final_whiteboard_data_url: final_data_url,
            edited_in_overtime,
            graded_blind_twice,
            in_time_grade,
            final_grade,
        });
    }

    let in_time_marks: i64 = reviewed.iter().map(|r| r.in_time_grade.marks_awarded).sum();
    let final_marks: i64 = reviewed.iter().map(|r| r.final_grade.marks_awarded).sum();
    let total_marks: i64 = reviewed.iter().map(|r| r.marks).sum();

    let synthesis = synthesize_practice_review(
        db,
        target_total_seconds,
        input.total_elapsed_seconds,
        input.reached_overtime,
        in_time_marks,
        final_marks,
        total_marks,
        &reviewed,
    )
    .await;

    let completed_at = Utc::now().to_rfc3339();
    let review_view = PracticePaperReviewView {
        paper_id: input.paper_id.clone(),
        title,
        completed_at: completed_at.clone(),
        target_total_seconds,
        total_elapsed_seconds: input.total_elapsed_seconds.max(0),
        reached_overtime: input.reached_overtime,
        in_time_marks,
        final_marks,
        total_marks,
        questions: reviewed,
        synthesis,
    };

    let review_json = serde_json::to_string(&review_view)?;
    {
        let conn = db.lock_conn()?;
        conn.execute(
            "UPDATE practice_papers
             SET status = 'completed',
                 total_elapsed_seconds = ?1,
                 reached_overtime = ?2,
                 review_json = ?3,
                 in_time_marks = ?4,
                 final_marks = ?5,
                 total_marks = ?6,
                 completed_at = ?7
             WHERE id = ?8",
            params![
                input.total_elapsed_seconds.max(0),
                if input.reached_overtime { 1 } else { 0 },
                review_json,
                in_time_marks,
                final_marks,
                total_marks,
                completed_at,
                input.paper_id,
            ],
        )?;
    }

    Ok(review_view)
}

pub fn get_practice_paper_review(
    db: &Database,
    paper_id: &str,
) -> AppResult<PracticePaperReviewView> {
    let conn = db.lock_conn()?;
    let review_json: Option<String> = conn
        .query_row(
            "SELECT review_json FROM practice_papers WHERE id = ?1",
            params![paper_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();

    let Some(json_str) = review_json else {
        return Err(AppError::Validation(format!(
            "No completed review found for practice paper '{paper_id}'"
        )));
    };
    let view: PracticePaperReviewView = serde_json::from_str(&json_str)?;
    Ok(view)
}

pub fn cancel_practice_paper(db: &Database, paper_id: &str) -> AppResult<()> {
    let conn = db.lock_conn()?;
    conn.execute(
        "UPDATE practice_papers SET status = 'cancelled' WHERE id = ?1 AND status = 'in_progress'",
        params![paper_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CreateConceptInput, CreateCourseInput, CreateLessonInput, CreateTopicInput};

    #[tokio::test]
    async fn practice_paper_blind_dual_grading_deduplicates_and_separates_overtime_marks() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();
        db.set_course_tags(&course.id, vec!["Physics".into()])
            .unwrap();
        let topic = db
            .create_topic(CreateTopicInput {
                course_id: course.id.clone(),
                title: "Waves".into(),
                description: None,
            })
            .unwrap();
        let lesson = db
            .create_lesson(CreateLessonInput {
                course_id: course.id.clone(),
                topic_id: Some(topic.id.clone()),
                title: "Diffraction".into(),
                description: None,
                estimated_minutes: Some(15),
            })
            .unwrap();

        for (title, prompt, criteria) in [
            (
                "Superposition",
                "State the principle of superposition.",
                vec![
                    "Resultant displacement equals vector sum of individual displacements",
                    "Applies at the point where two or more waves overlap",
                ],
            ),
            (
                "Coherence",
                "Define coherent wave sources.",
                vec![
                    "Waves have the same frequency",
                    "Constant phase difference between the sources",
                ],
            ),
            (
                "Diffraction Grating",
                "Explain why maxima occur at specific angles.",
                vec![
                    "Path difference between adjacent slits equals d sin theta",
                    "Constructive interference occurs when path difference equals n lambda",
                    "Waves arrive in phase so amplitudes reinforce",
                ],
            ),
        ] {
            db.create_concept(CreateConceptInput {
                lesson_id: lesson.id.clone(),
                title: title.into(),
                teaching_goal: Some("Core wave physics".into()),
                slide_deck_json: None,
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: Some(
                    json!([{
                        "prompt": prompt,
                        "marks": criteria.len(),
                        "criteria": criteria
                    }])
                    .to_string(),
                ),
            })
            .unwrap();
        }

        // Pool summary honors filters
        let pool = get_practice_pool_summary(
            &db,
            Some(PracticePoolFilter {
                course_id: Some(course.id.clone()),
                topic_id: Some(topic.id.clone()),
                tag: Some("Physics".into()),
            }),
        )
        .unwrap();
        assert_eq!(pool.total_eligible, 3);

        // Start 3-question paper
        let paper = start_practice_paper(
            &db,
            StartPracticePaperInput {
                course_id: Some(course.id.clone()),
                topic_id: Some(topic.id.clone()),
                tag: None,
                question_count: 3,
            },
        )
        .await
        .unwrap();
        assert_eq!(paper.questions.len(), 3);
        assert!(paper.target_total_seconds >= 135);

        // Map answers by concept title so test is independent of shuffle order:
        // - Superposition: untouched after 0:00 (deduplicated -> graded_blind_twice = false)
        // - Coherence: blank at 0:00, answered in overtime (0 in-time -> full final)
        // - Diffraction Grating: partial at 0:00, finished in overtime (graded_blind_twice = true)
        let answers: Vec<PracticeAnswerSubmission> = paper
            .questions
            .iter()
            .map(|q| match q.concept_title.as_str() {
                "Superposition" => {
                    let ans = "At the point where two or more waves overlap, the resultant displacement equals the vector sum of individual displacements.";
                    PracticeAnswerSubmission {
                        question_index: q.index,
                        elapsed_seconds: 65,
                        snapshot_text: ans.into(),
                        snapshot_whiteboard_png_base64: None,
                        snapshot_whiteboard_strokes_json: None,
                        final_text: ans.into(),
                        final_whiteboard_png_base64: None,
                        final_whiteboard_strokes_json: None,
                    }
                }
                "Coherence" => PracticeAnswerSubmission {
                    question_index: q.index,
                    elapsed_seconds: 90,
                    snapshot_text: "".into(),
                    snapshot_whiteboard_png_base64: None,
                    snapshot_whiteboard_strokes_json: None,
                    final_text: "Coherent sources emit waves with the same frequency and a constant phase difference between the sources.".into(),
                    final_whiteboard_png_base64: None,
                    final_whiteboard_strokes_json: None,
                },
                _ => PracticeAnswerSubmission {
                    question_index: q.index,
                    elapsed_seconds: 210,
                    snapshot_text: "Path difference between adjacent slits equals d sin theta.".into(),
                    snapshot_whiteboard_png_base64: None,
                    snapshot_whiteboard_strokes_json: None,
                    final_text: "Path difference between adjacent slits equals d sin theta. Constructive interference occurs when path difference equals n lambda because waves arrive in phase so amplitudes reinforce.".into(),
                    final_whiteboard_png_base64: None,
                    final_whiteboard_strokes_json: None,
                },
            })
            .collect();

        let review = submit_practice_paper(
            &db,
            SubmitPracticePaperInput {
                paper_id: paper.paper_id.clone(),
                total_elapsed_seconds: paper.target_total_seconds + 180,
                reached_overtime: true,
                answers,
            },
        )
        .await
        .unwrap();

        assert!(review.final_marks > review.in_time_marks);
        let sup = review
            .questions
            .iter()
            .find(|q| q.concept_title == "Superposition")
            .unwrap();
        assert!(!sup.edited_in_overtime);
        assert!(!sup.graded_blind_twice);
        assert_eq!(sup.in_time_grade.marks_awarded, sup.final_grade.marks_awarded);

        let coh = review
            .questions
            .iter()
            .find(|q| q.concept_title == "Coherence")
            .unwrap();
        assert_eq!(coh.in_time_grade.marks_awarded, 0);
        assert!(coh.final_grade.marks_awarded >= 1);

        let diff = review
            .questions
            .iter()
            .find(|q| q.concept_title == "Diffraction Grating")
            .unwrap();
        assert!(diff.edited_in_overtime);
        assert!(diff.graded_blind_twice);
        assert!(diff.final_grade.marks_awarded > diff.in_time_grade.marks_awarded);

        // Reload persisted review from SQLite
        let reloaded = get_practice_paper_review(&db, &paper.paper_id).unwrap();
        assert_eq!(reloaded.final_marks, review.final_marks);
        assert_eq!(reloaded.in_time_marks, review.in_time_marks);
    }
}
