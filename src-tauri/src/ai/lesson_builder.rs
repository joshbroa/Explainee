use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::ai::mcp_server::EmbeddedMcpManager;
use crate::ai::{resolve_provider, AiProviderConfig, LlmMessage, LlmRequest};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    ConceptRecord, CreateConceptInput, CreateLessonInput, LessonRecord, UpdateLessonInput,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateLessonInput {
    pub course_id: String,
    pub topic_id: Option<String>,
    pub lesson_id: Option<String>,
    pub lesson_title: String,
    pub custom_prompt: String,
    pub exam_calibration: Option<String>,
    pub concept_count: Option<u8>,
    pub selected_asset_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedLessonResult {
    pub lesson: LessonRecord,
    pub concepts: Vec<ConceptRecord>,
    pub provider_id: String,
    pub used_mcp: bool,
    pub summary: String,
    pub context_assets_used: usize,
}

fn slide_visual_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "kind": {
                "type": "string",
                "enum": [
                    "mechanism",
                    "interactive_graph",
                    "equation_walkthrough",
                    "compare_matrix",
                    "timeline_sequence",
                    "layered_anatomy"
                ]
            },
            "caption": { "type": "string" },
            "nodes": { "type": "array" },
            "edges": { "type": "array" },
            "xLabel": { "type": "string" },
            "yLabel": { "type": "string" },
            "xMin": { "type": "number" },
            "xMax": { "type": "number" },
            "yMin": { "type": "number" },
            "yMax": { "type": "number" },
            "showFringeStrip": { "type": "boolean" },
            "params": { "type": "array" },
            "curves": { "type": "array" },
            "markers": { "type": "array" },
            "readoutFormula": { "type": "string" },
            "readoutLabel": { "type": "string" },
            "readoutUnit": { "type": "string" },
            "formulaDisplay": { "type": "string" },
            "terms": { "type": "array" },
            "workedSubstitution": { "type": "string" },
            "columns": { "type": "array" },
            "stages": { "type": "array" },
            "conservedNote": { "type": "string" },
            "layers": { "type": "array" },
            "layerStyle": { "type": "string" }
        },
        "required": ["kind"]
    })
}

fn slide_item_schema() -> Value {
    let visual = slide_visual_schema();
    let beat = json!({
        "type": "object",
        "properties": {
            "id": { "type": "string" },
            "label": { "type": "string" },
            "headline": { "type": "string" },
            "explanation": { "type": "string" },
            "narration": { "type": "string" },
            "highlightIds": { "type": "array", "items": { "type": "string" } },
            "paramPreset": { "type": "object" },
            "callout": { "type": "string" }
        },
        "required": ["id", "label", "headline", "explanation", "narration"]
    });
    let checkpoint = json!({
        "type": "object",
        "properties": {
            "prompt": { "type": "string" },
            "options": { "type": "array", "items": { "type": "string" } },
            "correctIndex": { "type": "integer" },
            "explanation": { "type": "string" }
        },
        "required": ["prompt", "options", "correctIndex", "explanation"]
    });
    let deep_dive = json!({
        "type": "object",
        "properties": {
            "intuition": { "type": "string" },
            "pitfall": { "type": "string" },
            "workedExample": { "type": "string" }
        }
    });

    json!({
        "type": "object",
        "properties": {
            "title": { "type": "string" },
            "subtitle": { "type": "string" },
            "keyTakeaway": { "type": "string" },
            "visual": visual,
            "beats": { "type": "array", "items": beat },
            "checkpoint": checkpoint,
            "deepDive": deep_dive,
            "steps": { "type": "array", "items": { "type": "string" } },
            "diagramCaption": { "type": "string" },
            "narrationScript": { "type": "string" },
            "references": { "type": "array" }
        },
        "required": ["title", "visual", "beats", "steps", "narrationScript"]
    })
}

fn lesson_builder_schema() -> Value {
    let slide_item = slide_item_schema();
    let question_item = json!({
        "type": "object",
        "properties": {
            "prompt": { "type": "string" },
            "marks": { "type": "integer" },
            "sourceLabel": { "type": "string" },
            "criteria": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["prompt", "marks", "criteria"]
    });

    json!({
        "type": "object",
        "properties": {
            "lessonSummary": { "type": "string" },
            "concepts": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string" },
                        "teachingGoal": { "type": "string" },
                        "slides": { "type": "array", "items": slide_item },
                        "studentPromptContext": { "type": "string" },
                        "mentorPromptContext": { "type": "string" },
                        "questionBank": { "type": "array", "items": question_item }
                    },
                    "required": ["title", "teachingGoal", "slides", "studentPromptContext", "mentorPromptContext", "questionBank"]
                }
            }
        },
        "required": ["concepts"]
    })
}

pub async fn run_autonomous_lesson_builder(
    db: &Database,
    mcp_manager: &EmbeddedMcpManager,
    input: GenerateLessonInput,
) -> AppResult<GeneratedLessonResult> {
    let lesson_title = input.lesson_title.trim();
    if lesson_title.is_empty() {
        return Err(AppError::Validation("Lesson title cannot be empty".into()));
    }

    // 1) Resolve or create target lesson
    let lesson = if let Some(ref existing_id) = input.lesson_id {
        db.update_lesson(UpdateLessonInput {
            id: existing_id.clone(),
            topic_id: Some(input.topic_id.clone()),
            title: Some(lesson_title.to_string()),
            description: None,
            estimated_minutes: None,
            status: None,
        })?
    } else {
        db.create_lesson(CreateLessonInput {
            course_id: input.course_id.clone(),
            topic_id: input.topic_id.clone(),
            title: lesson_title.to_string(),
            description: Some(input.custom_prompt.chars().take(180).collect()),
            estimated_minutes: Some((input.concept_count.unwrap_or(3) as i64) * 6),
        })?
    };

    // 2) Gather BOTH Course-level and Lesson-level Context Vault assets
    let all_assets = db.list_context_assets(&input.course_id, Some(&lesson.id), true)?;
    let chosen_assets: Vec<_> = match &input.selected_asset_ids {
        Some(ids) if !ids.is_empty() => all_assets
            .into_iter()
            .filter(|a| ids.contains(&a.id))
            .collect(),
        _ => all_assets,
    };

    let mut context_digest = String::new();
    let mut image_paths = Vec::new();
    let mut primary_source_file: Option<(String, String)> = None;

    for asset in &chosen_assets {
        if primary_source_file.is_none() {
            primary_source_file = Some((asset.original_filename.clone(), asset.id.clone()));
        }
        if asset.mime_type.starts_with("image/") {
            let full = db.app_data_dir().join(&asset.relative_path);
            if full.exists() {
                image_paths.push(full);
            }
            continue;
        }
        if let Ok(preview) = db.get_context_asset_preview(&asset.id) {
            context_digest.push_str(&format!(
                "\n--- FILE: {} (assetId={}, kind={}) ---\n",
                asset.original_filename, asset.id, asset.asset_kind
            ));
            for page in preview.pages.iter().take(4) {
                let snippet: String = page.text.chars().take(900).collect();
                context_digest.push_str(&format!("[{}] {}\n", page.label, snippet));
            }
        }
    }

    // 3) Resolve configured AI provider + optional Embedded MCP server
    let bootstrap = db.get_bootstrap_state()?;
    let cfg = AiProviderConfig::from_json_str(&bootstrap.settings.ai_config_json);
    let provider_id = bootstrap.settings.ai_provider_id.clone();
    let provider = resolve_provider(&provider_id, &cfg);

    let is_cli = matches!(provider_id.as_str(), "claude_cli" | "codex_cli" | "custom_cli");
    let mcp_config_json = if is_cli && bootstrap.settings.mcp_enabled {
        mcp_manager.build_cli_mcp_config().await.ok()
    } else {
        None
    };
    let used_mcp = mcp_config_json.is_some();

    let concept_target = input.concept_count.unwrap_or(3).clamp(1, 6);
    let exam_board = input
        .exam_calibration
        .clone()
        .unwrap_or_else(|| "Strict Mark-Scheme Standard".into());

    let mut user_msg = format!(
        "LESSON_TITLE: {lesson_title}\nEXAM_CALIBRATION: {exam_board}\nTARGET_CONCEPT_COUNT: {concept_target}\n"
    );
    if let Some((fname, aid)) = &primary_source_file {
        user_msg.push_str(&format!(
            "PRIMARY_SOURCE_FILE: {fname}\nPRIMARY_SOURCE_ASSET_ID: {aid}\n"
        ));
    }
    user_msg.push_str(&format!("\nUSER TAILORING PROMPT:\n{}\n", input.custom_prompt));
    if !context_digest.is_empty() {
        user_msg.push_str(&format!("\nCONTEXT VAULT EXCERPTS:\n{context_digest}\n"));
    }

    let system_prompt = "You are the Explainee Autonomous Lesson Builder Agent. \
Produce a strict JSON object matching the provided JSON Schema containing ordered concepts, \
rich interactive visual explainer scenes (designed like a 3Blue1Brown / Brilliant.org narrated visual video), \
exam-style questions with explicit mark-scheme criteria (prioritizing uploaded past papers), \
and SPOILER-FREE mentor teaching goals (never include mark-scheme formulas or answer terms in teachingGoal). \
\n\nINTERACTIVE VISUAL EXPLAINER DESIGN RULES FOR `slides[]` (produce 2 distinct, in-depth scenes per concept): \
- Vary `visual.kind` across scenes to match the pedagogy: \
  1) `mechanism`: animated causal node-edge diagram (`nodes`: [{id, label, sublabel, detail, x (15..85), y (22..78), tone}], `edges`: [{id, from, to, label, animated: true}]). \
  2) `interactive_graph`: live slider-driven SVG plot (`xLabel`, `yLabel`, `xMin`, `xMax`, `yMin`, `yMax`, optional `showFringeStrip` for wave/intensity patterns, `params`: [{key, label, symbol, unit, min, max, step, defaultValue}], `curves`: [{id, label, expression, tone}] using safe math syntax like `cos(pi * d * x / lambda)^2` or `a * exp(-k * x)` with variable `x` and param keys, `markers`: [{id, xExpr, label}], optional `readoutFormula`/`readoutLabel`/`readoutUnit`). \
  3) `equation_walkthrough`: interactive formula anatomy (`formulaDisplay`, `terms`: [{id, symbol, name, unit, role, increaseEffect, tone}], `workedSubstitution`). \
  4) `compare_matrix`: side-by-side boundary-case comparison (`columns`: [{id, title, tag, summary, metrics: [{label, value (0..100), display}], bullets, tone}]). \
  5) `timeline_sequence`: 3-4 stage animated causal process (`stages`: [{id, stepLabel, title, summary, stateBadge, tone}], `conservedNote`). \
  6) `layered_anatomy`: stacked or concentric layers (`layers`: [{id, label, summary, detail, metric, tone}], `layerStyle`: \"stacked\" | \"concentric\"). \
- For EVERY scene, provide 3-4 synchronized `beats`: each beat must have `id`, short `label`, `headline`, deep `explanation`, natural spoken `narration` (1-2 conversational sentences in pure spoken English with NO raw LaTeX backslashes so TTS reads naturally), `highlightIds` matching the exact visual element IDs to spotlight on that beat, optional `paramPreset` (for `interactive_graph` beats that demonstrate sliding a parameter), and optional short `callout`. \
- MATH & LATEX FORMATTING: Use clean KaTeX LaTeX in `formulaDisplay` (e.g. `f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}`) and `terms[].symbol` (e.g. `\\lim_{h \\to 0}`), and wrap inline formulas in `explanation`, `workedSubstitution`, `checkpoint`, and `deepDive` inside `$...$` delimiters so they render crisply with KaTeX. NEVER put LaTeX backslashes inside `narration`. \
- Include a thoughtful `checkpoint` (Pause & Predict multiple-choice prediction with 3-4 options, `correctIndex`, and clear `explanation`) and `deepDive` (`intuition`, `pitfall`, `workedExample`) on every scene so the learning section is genuinely deep and interactive! \
- Also populate `steps` (mirroring beat explanations) and `narrationScript` (joining beat narrations) for compatibility. \
\n\nIMPORTANT FOR `questionBank[].prompt`: Write EVERY question naturally inside a genuine peer-tutoring narrative where a fellow student is asking the learner for help, NEVER as a dry imperative exam command. \
CRITICAL VARIATION RULE: Every single concept's question MUST have a completely unique, organic opening and phrasing — NEVER reuse a stock template like \"I'm stuck on a problem...\" across questions! Vary how the student brings it up (e.g., puzzling over a counter-intuitive result, asking why a specific scenario behaves a certain way, sharing where they got tangled mid-calculation, or wondering how to approach a particular problem).";

    let llm_resp = provider
        .complete(LlmRequest {
            system_prompt: system_prompt.into(),
            messages: vec![LlmMessage {
                role: "user".into(),
                content: user_msg,
                image_paths,
            }],
            json_schema: Some(lesson_builder_schema()),
            session_id: None,
            mcp_config_json,
            max_tokens: Some(8192),
        })
        .await?;

    // 4) Structured-JSON fallback & persistence:
    // If the CLI already wrote concepts via MCP, preserve them; otherwise parse structured JSON and save.
    let mut existing_concepts = db.list_concepts(&lesson.id)?;
    let mut summary = format!("Generated {lesson_title} using {provider_id}");

    if let Some(parsed) = llm_resp.parsed_json {
        if let Some(s) = parsed.get("lessonSummary").and_then(|v| v.as_str()) {
            summary = s.to_string();
        }
        if let Some(arr) = parsed.get("concepts").and_then(|v| v.as_array()) {
            if !arr.is_empty() {
                // Replace any draft concepts when regenerating
                for old in &existing_concepts {
                    let _ = db.delete_concept(&old.id);
                }
                existing_concepts.clear();

                for item in arr.iter().take(concept_target as usize) {
                    let title = item["title"]
                        .as_str()
                        .unwrap_or("Untitled Concept")
                        .to_string();
                    let teaching_goal = item["teachingGoal"]
                        .as_str()
                        .unwrap_or("Explain the core mechanism clearly without jargon.")
                        .to_string();
                    let slides_json = item
                        .get("slides")
                        .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "[]".into()))
                        .unwrap_or_else(|| "[]".into());
                    let student_prompt = item["studentPromptContext"]
                        .as_str()
                        .unwrap_or("")
                        .to_string();
                    let mentor_prompt = item["mentorPromptContext"]
                        .as_str()
                        .unwrap_or("")
                        .to_string();
                    let qbank_json = item
                        .get("questionBank")
                        .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "[]".into()))
                        .unwrap_or_else(|| "[]".into());

                    let created = db.create_concept(CreateConceptInput {
                        lesson_id: lesson.id.clone(),
                        title,
                        teaching_goal: Some(teaching_goal),
                        slide_deck_json: Some(slides_json),
                        student_prompt_context: Some(student_prompt),
                        mentor_prompt_context: Some(mentor_prompt),
                        question_bank_json: Some(qbank_json),
                    })?;
                    existing_concepts.push(created);
                }
            }
        }
    }

    let updated_lesson = db.update_lesson(UpdateLessonInput {
        id: lesson.id.clone(),
        topic_id: None,
        title: None,
        description: Some(summary.clone()),
        estimated_minutes: None,
        status: Some("ready".into()),
    })?;

    Ok(GeneratedLessonResult {
        lesson: updated_lesson,
        concepts: existing_concepts,
        provider_id: provider.id().to_string(),
        used_mcp,
        summary,
        context_assets_used: chosen_assets.len(),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::models::{AddContextAssetBytesInput, CreateCourseInput};

    #[tokio::test]
    async fn autonomous_lesson_builder_generates_and_persists_concepts_with_context_refs() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let mcp = EmbeddedMcpManager::new(Arc::clone(&db));

        let course = db
            .create_course(CreateCourseInput {
                title: "A-Level Physics".into(),
                description: None,
                accent_color: None,
            })
            .unwrap();

        let asset = db
            .add_context_asset_bytes(AddContextAssetBytesInput {
                course_id: course.id.clone(),
                lesson_id: None,
                filename: "AQA_Physics_Paper1_2024.pdf".into(),
                bytes: b"Past paper question on diffraction gratings.".to_vec(),
                asset_kind: Some("past_paper".into()),
            })
            .unwrap();

        let res = run_autonomous_lesson_builder(
            &db,
            &mcp,
            GenerateLessonInput {
                course_id: course.id.clone(),
                topic_id: None,
                lesson_id: None,
                lesson_title: "Diffraction Gratings".into(),
                custom_prompt: "Focus on d sin(theta) = n lambda and sharp maxima.".into(),
                exam_calibration: Some("AQA A-Level".into()),
                concept_count: Some(3),
                selected_asset_ids: Some(vec![asset.id.clone()]),
            },
        )
        .await
        .unwrap();

        assert_eq!(res.provider_id, "mock_demo");
        assert_eq!(res.lesson.status, "ready");
        assert_eq!(res.concepts.len(), 3);
        assert_eq!(res.context_assets_used, 1);
        assert!(res.concepts[0].slide_deck_json.contains(&asset.id));
    }
}
