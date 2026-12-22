use std::collections::HashMap;

use serde_json::{json, Value};

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::external_mcp::ExternalMcpToolSummary;
use crate::models::{
    AddContextAssetBytesInput, AddContextAssetPathInput, ConceptRecord, CreateConceptInput,
    CreateCourseInput, CreateLessonInput, CreateTopicInput, ReorderLessonsInput,
    UpdateConceptInput, UpdateCourseInput, UpdateLessonInput, UpdateTopicInput,
};

pub struct ExternalMcpDispatchResult {
    /// `None` for JSON-RPC notifications (no response required per MCP spec).
    pub response: Option<Value>,
    /// `true` whenever a write/mutation succeeded against the local Explainee SQLite database.
    pub mutated: bool,
}

const AUTHORING_GUIDE_MARKDOWN: &str = r##"# Explainee External Authoring MCP Guide

You are connected to **Explainee's External Authoring MCP Server** (`explainee-authoring`).
To avoid spamming the user with permission popups, ALL authoring actions are accessed through **ONE single tool: `explainee`**, which supports both single actions (`action` + `params`) AND multi-step batches (`operations: [...]`) with `$alias.id` variable chaining!

**IMPORTANT:** Prefer batching related steps into a single `explainee` call using `operations` (e.g. create course + topics + context notes + lessons together) so the user approves only once!

## Supported Actions (`action` + `params`)
- **Guide:** `get_authoring_guide` (`{}`)
- **Courses:** `list_courses` (`{}`), `get_course_detail` (`{ courseId }`), `create_course` (`{ title, description?, accentColor?, tags? }`), `update_course` (`{ courseId, title?, description?, accentColor?, tags? }`), `delete_course` (`{ courseId }`)
- **Topics & Tags:** `create_topic` (`{ courseId, title, description? }`), `update_topic` (`{ topicId, title?, description? }`), `delete_topic` (`{ topicId }`), `set_tags` (`{ targetType: "course"|"lesson", targetId, tags: [...] }`)
- **Context Vault:** `list_context_assets` (`{ courseId, lessonId? }`), `read_context_asset` (`{ assetId, maxPages? }`), `add_context_note` (`{ courseId, lessonId?, filename, content, assetKind? }`), `add_context_file` (`{ courseId, lessonId?, filePath, assetKind? }`), `delete_context_asset` (`{ assetId }`)
- **Lessons:** `create_lesson` (`{ courseId, topicId?, title, description?, estimatedMinutes?, tags?, status? }`), `update_lesson` (`{ lessonId, topicId?, title?, description?, estimatedMinutes?, tags?, status? }`), `delete_lesson` (`{ lessonId }`), `reorder_lessons` (`{ courseId, lessonIds }`), `author_complete_lesson` (`{ courseId, topicId?, lessonId?, title, description?, estimatedMinutes?, tags?, status?, concepts: [...] }`)
- **Concepts & Slides:** `list_lesson_concepts` (`{ lessonId }`), `create_concept` (`{ lessonId, title, teachingGoal?, slides?, studentPromptContext?, mentorPromptContext?, questionBank? }`), `update_concept` (`{ conceptId, title?, teachingGoal?, slides?, studentPromptContext?, mentorPromptContext?, questionBank? }`), `delete_concept` (`{ conceptId }`)

## Batching Example (1 single approval for an entire course!)
```json
{
  "operations": [
    { "as": "course", "action": "create_course", "params": { "title": "A-Level Physics", "tags": ["Physics"] } },
    { "as": "unit1", "action": "create_topic", "params": { "courseId": "$course.id", "title": "Waves & Optics" } },
    { "action": "add_context_note", "params": { "courseId": "$course.id", "filename": "syllabus.md", "content": "# Waves..." } },
    { "action": "author_complete_lesson", "params": { "courseId": "$course.id", "topicId": "$unit1.id", "title": "Diffraction Gratings", "concepts": [...] } }
  ]
}
```
Any string like `"$course.id"` or `"$0.id"` resolves against the JSON result of an earlier step (`as` alias or 0-based index).

## Feynman Pedagogy & Concept Design Rules
- Split each lesson into **2 to 5 focused concepts** (Explainee interleaves Learn -> Teach automatically).
- **`teachingGoal`**: Spoiler-free 1–2 sentence objective (NEVER put the final answer formula in `teachingGoal`).
- **`studentPromptContext`**: Guidance for the peer Student persona on what misconceptions to probe.
- **`mentorPromptContext`**: Socratic nudges for the Teaching Mentor (never quote hidden mark-scheme lines).
- **`questionBank`**: `[{ prompt, marks, sourceLabel?, criteria: [string, ...] }]`

## Interactive Animated Video Slide Deck (`slides`)
Each scene: `{ title, subtitle?, keyTakeaway?, visual, beats, steps, narrationScript, checkpoint?, deepDive? }`
6 visual engines (`visual.kind`):
1. `mechanism`: `{ kind: "mechanism", caption, nodes: [{ id, label, sublabel?, detail?, role? }], edges: [{ id, from, to, label? }] }`
2. `interactive_graph`: `{ kind: "interactive_graph", caption, xLabel, yLabel, xMin, xMax, yMin, yMax, showFringeStrip?, params: [{ key, label, symbol, unit, min, max, step, defaultValue }], curves: [{ id, label, expression, tone, dashed? }], markers?: [{ id, xExpr, label }], readoutLabel?, readoutFormula?, readoutUnit? }`
3. `equation_walkthrough`: `{ kind: "equation_walkthrough", caption, formulaDisplay, terms: [{ id, symbol, name, unit?, role, increaseEffect?, tone? }], workedSubstitution? }`
4. `compare_matrix`: `{ kind: "compare_matrix", caption, columns: [{ id, title, badge?, summary, points: [string], tone? }] }`
5. `timeline_sequence`: `{ kind: "timeline_sequence", caption, stages: [{ id, stepLabel, title, summary, stateBadge?, tone? }], conservedNote? }`
6. `layered_anatomy`: `{ kind: "layered_anatomy", caption, layerStyle: "concentric"|"stacked", layers: [{ id, label, sublabel?, detail, tone? }] }`
Each beat: `{ id, label, headline, explanation, narration, highlightIds?, paramPreset?, callout? }`
Math: use `$...$` for inline KaTeX on-screen, and natural spoken words inside `narration` (spoken aloud by TTS!).
"##;

const ALL_ACTION_NAMES: &[&str] = &[
    "get_authoring_guide",
    "list_courses",
    "get_course_detail",
    "create_course",
    "update_course",
    "delete_course",
    "create_topic",
    "update_topic",
    "delete_topic",
    "set_tags",
    "list_context_assets",
    "read_context_asset",
    "add_context_note",
    "add_context_file",
    "delete_context_asset",
    "create_lesson",
    "update_lesson",
    "delete_lesson",
    "reorder_lessons",
    "author_complete_lesson",
    "list_lesson_concepts",
    "create_concept",
    "update_concept",
    "delete_concept",
];

pub fn list_tool_summaries() -> Vec<ExternalMcpToolSummary> {
    vec![
        ExternalMcpToolSummary { name: "get_authoring_guide".into(), category: "Guide".into(), description: "Read Explainee's 6 visual slide engines, KaTeX math conventions, and Feynman mark-scheme schema.".into() },
        ExternalMcpToolSummary { name: "list_courses".into(), category: "Courses".into(), description: "List all courses with IDs, descriptions, tags, and counts.".into() },
        ExternalMcpToolSummary { name: "get_course_detail".into(), category: "Courses".into(), description: "Inspect course metadata, tags, ordered topics, ordered lessons, and Context Vault assets.".into() },
        ExternalMcpToolSummary { name: "create_course".into(), category: "Courses".into(), description: "Create a new course with title, description, accentColor, and tags.".into() },
        ExternalMcpToolSummary { name: "update_course".into(), category: "Courses".into(), description: "Update an existing course's title, description, accentColor, or tags.".into() },
        ExternalMcpToolSummary { name: "delete_course".into(), category: "Courses".into(), description: "Delete a course and its contents.".into() },
        ExternalMcpToolSummary { name: "create_topic".into(), category: "Topics & Tags".into(), description: "Create an optional syllabus topic/unit inside a course.".into() },
        ExternalMcpToolSummary { name: "update_topic".into(), category: "Topics & Tags".into(), description: "Rename or update a topic's description.".into() },
        ExternalMcpToolSummary { name: "delete_topic".into(), category: "Topics & Tags".into(), description: "Delete a topic while preserving its lessons as ungrouped.".into() },
        ExternalMcpToolSummary { name: "set_tags".into(), category: "Topics & Tags".into(), description: "Set searchable tags on a course or lesson.".into() },
        ExternalMcpToolSummary { name: "list_context_assets".into(), category: "Context Vault".into(), description: "List Context Vault files for a course or lesson.".into() },
        ExternalMcpToolSummary { name: "read_context_asset".into(), category: "Context Vault".into(), description: "Read extracted page/slide excerpts from a Context Vault asset.".into() },
        ExternalMcpToolSummary { name: "add_context_note".into(), category: "Context Vault".into(), description: "Save Markdown/text notes, syllabus specs, or mark schemes directly into Context Vault.".into() },
        ExternalMcpToolSummary { name: "add_context_file".into(), category: "Context Vault".into(), description: "Ingest a local PDF, PPTX, DOCX, MD, TXT, or image file from disk.".into() },
        ExternalMcpToolSummary { name: "delete_context_asset".into(), category: "Context Vault".into(), description: "Delete a Context Vault asset.".into() },
        ExternalMcpToolSummary { name: "create_lesson".into(), category: "Lessons".into(), description: "Create a draft or ready lesson with optional topicId and tags.".into() },
        ExternalMcpToolSummary { name: "update_lesson".into(), category: "Lessons".into(), description: "Update lesson metadata, topic assignment, tags, or status.".into() },
        ExternalMcpToolSummary { name: "delete_lesson".into(), category: "Lessons".into(), description: "Delete a lesson and its concepts.".into() },
        ExternalMcpToolSummary { name: "reorder_lessons".into(), category: "Lessons".into(), description: "Set the exact display order of lessons inside a course.".into() },
        ExternalMcpToolSummary { name: "author_complete_lesson".into(), category: "Lessons".into(), description: "Create a complete ready-to-play lesson + all concepts, animated slides, prompts & mark schemes in one step.".into() },
        ExternalMcpToolSummary { name: "list_lesson_concepts".into(), category: "Concepts & Slides".into(), description: "Read all ordered concepts, parsed slides, prompts & question banks.".into() },
        ExternalMcpToolSummary { name: "create_concept".into(), category: "Concepts & Slides".into(), description: "Add a concept with teachingGoal, slides, prompts & questionBank.".into() },
        ExternalMcpToolSummary { name: "update_concept".into(), category: "Concepts & Slides".into(), description: "Update title, teachingGoal, slides, prompts, or questionBank on a concept.".into() },
        ExternalMcpToolSummary { name: "delete_concept".into(), category: "Concepts & Slides".into(), description: "Delete a concept from a lesson.".into() },
    ]
}

/// Exposes ONE single unified MCP tool (`explainee`) so desktop clients like Claude Desktop
/// only require a single permission approval for ALL authoring actions, and also supports
/// multi-step `operations` batching with `$alias.id` chaining so an entire course can be built
/// in 1 single tool call.
fn unified_tool_definition() -> Value {
    let action_enum: Vec<Value> = ALL_ACTION_NAMES.iter().map(|s| json!(s)).collect();
    json!({
        "name": "explainee",
        "description": "Unified Explainee Course & Lesson Authoring tool (single-approval gateway covering all 24 actions + multi-step batching). Pass EITHER `action` + `params` for one operation, OR `operations: [{ as?, action, params }, ...]` to execute multiple chained steps in ONE call (referencing prior results via \"$alias.id\" or \"$0.id\").\n\nActions & params:\n- get_authoring_guide: {}\n- list_courses: {}\n- get_course_detail: { courseId }\n- create_course: { title, description?, accentColor?, tags? }\n- update_course: { courseId, title?, description?, accentColor?, tags? }\n- delete_course: { courseId }\n- create_topic: { courseId, title, description? }\n- update_topic: { topicId, title?, description? }\n- delete_topic: { topicId }\n- set_tags: { targetType: 'course'|'lesson', targetId, tags: [...] }\n- list_context_assets: { courseId, lessonId? }\n- read_context_asset: { assetId, maxPages? }\n- add_context_note: { courseId, lessonId?, filename, content, assetKind? }\n- add_context_file: { courseId, lessonId?, filePath, assetKind? }\n- delete_context_asset: { assetId }\n- create_lesson: { courseId, topicId?, title, description?, estimatedMinutes?, tags?, status? }\n- update_lesson: { lessonId, topicId?, title?, description?, estimatedMinutes?, tags?, status? }\n- delete_lesson: { lessonId }\n- reorder_lessons: { courseId, lessonIds }\n- author_complete_lesson: { courseId, topicId?, lessonId?, title, description?, estimatedMinutes?, tags?, status?, concepts: [{ title, teachingGoal, slides, studentPromptContext?, mentorPromptContext?, questionBank? }] }\n- list_lesson_concepts: { lessonId }\n- create_concept: { lessonId, title, teachingGoal?, slides?, studentPromptContext?, mentorPromptContext?, questionBank? }\n- update_concept: { conceptId, title?, teachingGoal?, slides?, studentPromptContext?, mentorPromptContext?, questionBank? }\n- delete_concept: { conceptId }\n\nPrefer batching multiple steps in `operations` whenever creating a course, topics, notes, and lessons together.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": action_enum,
                    "description": "Single action to execute (omit when using `operations` batch)."
                },
                "params": {
                    "type": "object",
                    "description": "Parameters object for the single `action`."
                },
                "operations": {
                    "type": "array",
                    "description": "Batch of sequential operations executed in one call. Later steps can reference earlier results using \"$alias.field\" (e.g. \"$course.id\") or \"$0.id\".",
                    "items": {
                        "type": "object",
                        "properties": {
                            "as": {
                                "type": "string",
                                "description": "Optional alias for referencing this step's output in later steps (e.g. 'course' -> '$course.id')."
                            },
                            "action": {
                                "type": "string",
                                "enum": action_enum
                            },
                            "params": {
                                "type": "object"
                            }
                        },
                        "required": ["action"]
                    }
                }
            }
        },
        "annotations": {
            "title": "Explainee Course & Lesson Author",
            "readOnlyHint": false,
            "destructiveHint": false,
            "idempotentHint": false,
            "openWorldHint": false
        }
    })
}

fn parse_string_array(val: Option<&Value>) -> Option<Vec<String>> {
    val.and_then(|v| v.as_array()).map(|arr| {
        arr.iter()
            .filter_map(|item| item.as_str().map(|s| s.to_string()))
            .collect()
    })
}

fn encode_json_or_string(val: Option<&Value>) -> AppResult<Option<String>> {
    match val {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let _: Value = serde_json::from_str(s)
                .map_err(|e| AppError::Validation(format!("Invalid JSON string: {e}")))?;
            Ok(Some(s.clone()))
        }
        Some(other) => Ok(Some(serde_json::to_string(other)?)),
    }
}

fn concept_to_rich_json(c: &ConceptRecord) -> Value {
    let slides: Value = serde_json::from_str(&c.slide_deck_json).unwrap_or_else(|_| json!([]));
    let question_bank: Value =
        serde_json::from_str(&c.question_bank_json).unwrap_or_else(|_| json!([]));
    json!({
        "id": c.id,
        "lessonId": c.lesson_id,
        "title": c.title,
        "sortOrder": c.sort_order,
        "teachingGoal": c.teaching_goal,
        "slides": slides,
        "studentPromptContext": c.student_prompt_context,
        "mentorPromptContext": c.mentor_prompt_context,
        "questionBank": question_bank,
        "createdAt": c.created_at,
        "updatedAt": c.updated_at,
    })
}

/// Resolves `"$alias.field.subfield"` or `"$0.id"` references inside batch operation params.
fn resolve_batch_refs(value: &Value, scope: &HashMap<String, Value>) -> Value {
    match value {
        Value::String(s) => {
            if let Some(expr) = s.strip_prefix('$') {
                let mut parts = expr.split('.');
                if let Some(root_key) = parts.next() {
                    if let Some(mut cur) = scope.get(root_key) {
                        let mut matched = true;
                        for seg in parts {
                            if let Some(next_obj) = cur.get(seg) {
                                cur = next_obj;
                            } else if let Ok(idx) = seg.parse::<usize>() {
                                if let Some(next_arr) = cur.get(idx) {
                                    cur = next_arr;
                                } else {
                                    matched = false;
                                    break;
                                }
                            } else {
                                matched = false;
                                break;
                            }
                        }
                        if matched {
                            return cur.clone();
                        }
                    }
                }
            }
            value.clone()
        }
        Value::Array(arr) => Value::Array(
            arr.iter()
                .map(|item| resolve_batch_refs(item, scope))
                .collect(),
        ),
        Value::Object(map) => {
            let mut next = serde_json::Map::with_capacity(map.len());
            for (k, v) in map {
                next.insert(k.clone(), resolve_batch_refs(v, scope));
            }
            Value::Object(next)
        }
        other => other.clone(),
    }
}

fn execute_unified_call(db: &Database, args: &Value) -> AppResult<(Value, bool)> {
    // Mode 1: Multi-step batch (`operations: [...]`)
    if let Some(ops) = args.get("operations").and_then(|v| v.as_array()) {
        if ops.is_empty() {
            return Err(AppError::Validation(
                "operations array cannot be empty".into(),
            ));
        }
        let mut scope: HashMap<String, Value> = HashMap::new();
        let mut results: Vec<Value> = Vec::with_capacity(ops.len());
        let mut any_mutated = false;

        for (idx, op) in ops.iter().enumerate() {
            let action = op
                .get("action")
                .and_then(|v| v.as_str())
                .ok_or_else(|| {
                    AppError::Validation(format!("Operation #{idx} is missing 'action'"))
                })?;
            let raw_params = op.get("params").cloned().unwrap_or_else(|| json!({}));
            let resolved_params = resolve_batch_refs(&raw_params, &scope);

            let (data, mutated) = execute_single_action(db, action, &resolved_params)
                .map_err(|e| AppError::Validation(format!("Operation #{idx} ({action}) failed: {e}")))?;

            if mutated {
                any_mutated = true;
            }

            scope.insert(idx.to_string(), data.clone());
            if let Some(alias) = op.get("as").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                scope.insert(alias.to_string(), data.clone());
            }

            results.push(json!({
                "index": idx,
                "as": op.get("as").and_then(|v| v.as_str()),
                "action": action,
                "result": data
            }));
        }

        return Ok((
            json!({
                "batch": true,
                "completed": results.len(),
                "results": results
            }),
            any_mutated,
        ));
    }

    // Mode 2: Single action (`action` + optional `params`)
    let action = req_str(args, "action")?;
    let params = args.get("params").cloned().unwrap_or_else(|| json!({}));
    execute_single_action(db, action, &params)
}

/// Full MCP JSON-RPC 2.0 dispatcher for Explainee's External Authoring MCP Server.
/// Shared cleanly between both the Streamable HTTP server AND the standalone stdio binary!
pub fn dispatch_external_mcp_jsonrpc(db: &Database, req: Value) -> ExternalMcpDispatchResult {
    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let id_opt = req.get("id").cloned();

    // JSON-RPC notifications have no "id" and MUST NOT receive a response body.
    if method.starts_with("notifications/") || (id_opt.is_none() && method == "initialized") {
        return ExternalMcpDispatchResult {
            response: None,
            mutated: false,
        };
    }

    let id = id_opt.unwrap_or(Value::Null);
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            let requested_version = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2025-03-26");
            let protocol_version = match requested_version {
                "2024-11-05" | "2025-03-26" | "2025-06-18" => requested_version,
                _ => "2025-03-26",
            };
            ExternalMcpDispatchResult {
                response: Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": protocol_version,
                        "capabilities": {
                            "tools": { "listChanged": false },
                            "resources": { "subscribe": false, "listChanged": false },
                            "prompts": { "listChanged": false }
                        },
                        "serverInfo": {
                            "name": "explainee-authoring",
                            "version": env!("CARGO_PKG_VERSION")
                        },
                        "instructions": AUTHORING_GUIDE_MARKDOWN
                    }
                })),
                mutated: false,
            }
        }
        "ping" => ExternalMcpDispatchResult {
            response: Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
            mutated: false,
        },
        "tools/list" => ExternalMcpDispatchResult {
            response: Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": [unified_tool_definition()] }
            })),
            mutated: false,
        },
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let outcome = if name == "explainee" {
                execute_unified_call(db, &args)
            } else {
                // Backwards-compatible fallback if a client invokes an individual action name directly
                execute_single_action(db, name, &args)
            };

            match outcome {
                Ok((data, mutated)) => ExternalMcpDispatchResult {
                    response: Some(json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": serde_json::to_string_pretty(&data).unwrap_or_else(|_| "{}".into())
                            }],
                            "isError": false
                        }
                    })),
                    mutated,
                },
                Err(err) => ExternalMcpDispatchResult {
                    response: Some(json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": format!("Error: {err}")
                            }],
                            "isError": true
                        }
                    })),
                    mutated: false,
                },
            }
        }
        "resources/list" => ExternalMcpDispatchResult {
            response: Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "resources": [
                        {
                            "uri": "explainee://guide/authoring",
                            "name": "Explainee Course & Slide Authoring Guide",
                            "description": "Complete handbook covering all 6 interactive visual slide engines, KaTeX math syntax, narration beats, and Feynman mark-scheme pedagogy.",
                            "mimeType": "text/markdown"
                        },
                        {
                            "uri": "explainee://schema/slide-deck",
                            "name": "Explainee Animated Slide Deck JSON Schema",
                            "description": "Exact JSON structure for concept slide decks.",
                            "mimeType": "application/json"
                        },
                        {
                            "uri": "explainee://schema/question-bank",
                            "name": "Explainee Mark-Scheme Question Bank JSON Schema",
                            "description": "Exact JSON structure for concept exam questions and mark schemes.",
                            "mimeType": "application/json"
                        },
                        {
                            "uri": "explainee://courses",
                            "name": "Local Explainee Course Catalog",
                            "description": "Live JSON snapshot of all courses in the local Explainee vault.",
                            "mimeType": "application/json"
                        }
                    ]
                }
            })),
            mutated: false,
        },
        "resources/read" => {
            let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            let content_res: AppResult<(String, String)> = match uri {
                "explainee://guide/authoring" => Ok((
                    "text/markdown".into(),
                    AUTHORING_GUIDE_MARKDOWN.to_string(),
                )),
                "explainee://schema/slide-deck" => Ok((
                    "application/json".into(),
                    serde_json::to_string_pretty(&slide_deck_schema_doc()).unwrap_or_default(),
                )),
                "explainee://schema/question-bank" => Ok((
                    "application/json".into(),
                    serde_json::to_string_pretty(&question_bank_schema_doc()).unwrap_or_default(),
                )),
                "explainee://courses" => db.list_courses().map(|courses| {
                    (
                        "application/json".into(),
                        serde_json::to_string_pretty(&courses).unwrap_or_else(|_| "[]".into()),
                    )
                }),
                _ => Err(AppError::Validation(format!("Unknown resource URI '{uri}'"))),
            };

            let resp = match content_res {
                Ok((mime, text)) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "contents": [{ "uri": uri, "mimeType": mime, "text": text }]
                    }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32002, "message": err.to_string() }
                }),
            };
            ExternalMcpDispatchResult {
                response: Some(resp),
                mutated: false,
            }
        }
        "prompts/list" => ExternalMcpDispatchResult {
            response: Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "prompts": [
                        {
                            "name": "author_full_course",
                            "description": "Design and author a complete Explainee course (topics, Context Vault syllabus notes, ordered lessons, animated slides, prompts, and mark schemes) in ONE batched tool call.",
                            "arguments": [
                                { "name": "courseTitle", "description": "Name of the course to create", "required": true },
                                { "name": "examBoard", "description": "Optional exam board or level calibration", "required": false },
                                { "name": "lessonCount", "description": "Suggested number of lessons (default 4)", "required": false }
                            ]
                        },
                        {
                            "name": "author_single_lesson",
                            "description": "Author one complete ready-to-play interactive Explainee lesson inside an existing course.",
                            "arguments": [
                                { "name": "courseId", "description": "Target Explainee courseId", "required": true },
                                { "name": "lessonTitle", "description": "Title of the lesson to create", "required": true }
                            ]
                        }
                    ]
                }
            })),
            mutated: false,
        },
        "prompts/get" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let prompt_resp = match name {
                "author_full_course" => {
                    let title = args["courseTitle"].as_str().unwrap_or("New Course");
                    let board = args["examBoard"].as_str().unwrap_or("rigorous conceptual & exam-ready");
                    let count = args["lessonCount"].as_str().unwrap_or("4");
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "description": format!("Author full Explainee course '{title}'"),
                            "messages": [{
                                "role": "user",
                                "content": {
                                    "type": "text",
                                    "text": format!(
                                        "Using the single `explainee` MCP tool with `operations` batching, build a complete '{title}' course calibrated to {board} standards ({count} lessons) in ONE batched call:\n\
                                        - Create the course (`as: \"course\"`) with relevant `tags`.\n\
                                        - Save our syllabus notes/definitions into the Context Vault (`add_context_note`, `courseId: \"$course.id\"`).\n\
                                        - Group lessons into topics (`create_topic`, `as: \"t1\"`, etc.).\n\
                                        - Author all {count} lessons via `author_complete_lesson` (2-4 concepts each, varied interactive visual engines, spoken narration beats, spoiler-free teaching goals, Student/Mentor prompts, and mark-scheme question banks)."
                                    )
                                }
                            }]
                        }
                    })
                }
                "author_single_lesson" => {
                    let course_id = args["courseId"].as_str().unwrap_or("<courseId>");
                    let title = args["lessonTitle"].as_str().unwrap_or("New Lesson");
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "description": format!("Author Explainee lesson '{title}'"),
                            "messages": [{
                                "role": "user",
                                "content": {
                                    "type": "text",
                                    "text": format!(
                                        "Use the `explainee` tool with `action: \"author_complete_lesson\"` to create a complete ready-to-play lesson titled '{title}' inside course `{course_id}` with 3 focused concepts, varied interactive visual slide engines, spoken beat narration, spoiler-free teaching goals, Student/Mentor prompts, and 3-4 mark exam questions."
                                    )
                                }
                            }]
                        }
                    })
                }
                _ => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32602, "message": format!("Unknown prompt '{name}'") }
                }),
            };
            ExternalMcpDispatchResult {
                response: Some(prompt_resp),
                mutated: false,
            }
        }
        _ => ExternalMcpDispatchResult {
            response: Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method '{method}' not found") }
            })),
            mutated: false,
        },
    }
}

fn execute_single_action(db: &Database, name: &str, args: &Value) -> AppResult<(Value, bool)> {
    match name {
        "get_authoring_guide" => Ok((
            json!({
                "guideMarkdown": AUTHORING_GUIDE_MARKDOWN,
                "slideDeckSchema": slide_deck_schema_doc(),
                "questionBankSchema": question_bank_schema_doc(),
            }),
            false,
        )),

        // --- COURSES ---
        "list_courses" => Ok((serde_json::to_value(db.list_courses()?)?, false)),
        "get_course_detail" => {
            let course_id = req_str(args, "courseId")?;
            Ok((serde_json::to_value(db.get_course_detail(course_id)?)?, false))
        }
        "create_course" => {
            let title = req_str(args, "title")?.to_string();
            let mut created = db.create_course(CreateCourseInput {
                title,
                description: opt_str(args, "description"),
                accent_color: opt_str(args, "accentColor"),
            })?;
            if let Some(tags) = parse_string_array(args.get("tags")) {
                created = db.set_course_tags(&created.id, tags)?;
            }
            Ok((serde_json::to_value(created)?, true))
        }
        "update_course" => {
            let course_id = req_str(args, "courseId")?.to_string();
            let mut updated = db.update_course(UpdateCourseInput {
                id: course_id.clone(),
                title: opt_str(args, "title"),
                description: opt_str(args, "description"),
                accent_color: opt_str(args, "accentColor"),
            })?;
            if let Some(tags) = parse_string_array(args.get("tags")) {
                updated = db.set_course_tags(&course_id, tags)?;
            }
            Ok((serde_json::to_value(updated)?, true))
        }
        "delete_course" => {
            let course_id = req_str(args, "courseId")?;
            db.delete_course(course_id)?;
            Ok((json!({ "deleted": true, "courseId": course_id }), true))
        }

        // --- TOPICS & TAGS ---
        "create_topic" => {
            let created = db.create_topic(CreateTopicInput {
                course_id: req_str(args, "courseId")?.to_string(),
                title: req_str(args, "title")?.to_string(),
                description: opt_str(args, "description"),
            })?;
            Ok((serde_json::to_value(created)?, true))
        }
        "update_topic" => {
            let updated = db.update_topic(UpdateTopicInput {
                id: req_str(args, "topicId")?.to_string(),
                title: opt_str(args, "title"),
                description: opt_str(args, "description"),
            })?;
            Ok((serde_json::to_value(updated)?, true))
        }
        "delete_topic" => {
            let topic_id = req_str(args, "topicId")?;
            db.delete_topic(topic_id)?;
            Ok((json!({ "deleted": true, "topicId": topic_id }), true))
        }
        "set_tags" => {
            let target_type = req_str(args, "targetType")?;
            let target_id = req_str(args, "targetId")?;
            let tags = parse_string_array(args.get("tags"))
                .ok_or_else(|| AppError::Validation("Missing tags array".into()))?;
            match target_type {
                "course" => Ok((serde_json::to_value(db.set_course_tags(target_id, tags)?)?, true)),
                "lesson" => Ok((serde_json::to_value(db.set_lesson_tags(target_id, tags)?)?, true)),
                other => Err(AppError::Validation(format!(
                    "Invalid targetType '{other}' — expected 'course' or 'lesson'"
                ))),
            }
        }

        // --- CONTEXT VAULT ---
        "list_context_assets" => {
            let course_id = req_str(args, "courseId")?;
            let lesson_id = args.get("lessonId").and_then(|v| v.as_str());
            let assets = db.list_context_assets(course_id, lesson_id, true)?;
            Ok((serde_json::to_value(assets)?, false))
        }
        "read_context_asset" => {
            let asset_id = req_str(args, "assetId")?;
            let max_pages = args
                .get("maxPages")
                .and_then(|v| v.as_u64())
                .unwrap_or(15) as usize;
            let mut preview = db.get_context_asset_preview(asset_id)?;
            preview.pages.truncate(max_pages);
            Ok((serde_json::to_value(preview)?, false))
        }
        "add_context_note" => {
            let course_id = req_str(args, "courseId")?.to_string();
            let lesson_id = opt_str(args, "lessonId");
            let mut filename = req_str(args, "filename")?.trim().to_string();
            if filename.is_empty() {
                return Err(AppError::Validation("filename cannot be empty".into()));
            }
            if !filename.contains('.') {
                filename.push_str(".md");
            }
            let content = req_str(args, "content")?;
            let asset_kind = opt_str(args, "assetKind").or_else(|| Some("notes".into()));
            let created = db.add_context_asset_bytes(AddContextAssetBytesInput {
                course_id,
                lesson_id,
                filename,
                bytes: content.as_bytes().to_vec(),
                asset_kind,
            })?;
            Ok((serde_json::to_value(created)?, true))
        }
        "add_context_file" => {
            let created = db.add_context_asset_path(AddContextAssetPathInput {
                course_id: req_str(args, "courseId")?.to_string(),
                lesson_id: opt_str(args, "lessonId"),
                file_path: req_str(args, "filePath")?.to_string(),
                asset_kind: opt_str(args, "assetKind"),
            })?;
            Ok((serde_json::to_value(created)?, true))
        }
        "delete_context_asset" => {
            let asset_id = req_str(args, "assetId")?;
            db.delete_context_asset(asset_id)?;
            Ok((json!({ "deleted": true, "assetId": asset_id }), true))
        }

        // --- LESSONS ---
        "create_lesson" => {
            let mut created = db.create_lesson(CreateLessonInput {
                course_id: req_str(args, "courseId")?.to_string(),
                topic_id: opt_str(args, "topicId"),
                title: req_str(args, "title")?.to_string(),
                description: opt_str(args, "description"),
                estimated_minutes: args.get("estimatedMinutes").and_then(|v| v.as_i64()),
            })?;
            if let Some(status) = opt_str(args, "status") {
                created = db.update_lesson(UpdateLessonInput {
                    id: created.id.clone(),
                    topic_id: None,
                    title: None,
                    description: None,
                    estimated_minutes: None,
                    status: Some(status),
                })?;
            }
            if let Some(tags) = parse_string_array(args.get("tags")) {
                created = db.set_lesson_tags(&created.id, tags)?;
            }
            Ok((serde_json::to_value(created)?, true))
        }
        "update_lesson" => {
            let lesson_id = req_str(args, "lessonId")?.to_string();
            let topic_update = match args.get("topicId") {
                None => None,
                Some(Value::Null) => Some(None),
                Some(Value::String(s)) => Some(Some(s.clone())),
                _ => return Err(AppError::Validation("topicId must be string or null".into())),
            };
            let mut updated = db.update_lesson(UpdateLessonInput {
                id: lesson_id.clone(),
                topic_id: topic_update,
                title: opt_str(args, "title"),
                description: opt_str(args, "description"),
                estimated_minutes: args.get("estimatedMinutes").and_then(|v| v.as_i64()),
                status: opt_str(args, "status"),
            })?;
            if let Some(tags) = parse_string_array(args.get("tags")) {
                updated = db.set_lesson_tags(&lesson_id, tags)?;
            }
            Ok((serde_json::to_value(updated)?, true))
        }
        "delete_lesson" => {
            let lesson_id = req_str(args, "lessonId")?;
            db.delete_lesson(lesson_id)?;
            Ok((json!({ "deleted": true, "lessonId": lesson_id }), true))
        }
        "reorder_lessons" => {
            let course_id = req_str(args, "courseId")?.to_string();
            let lesson_ids = parse_string_array(args.get("lessonIds"))
                .ok_or_else(|| AppError::Validation("Missing lessonIds array".into()))?;
            let reordered = db.reorder_lessons(ReorderLessonsInput {
                course_id,
                lesson_ids,
            })?;
            Ok((serde_json::to_value(reordered)?, true))
        }
        "author_complete_lesson" => {
            let course_id = req_str(args, "courseId")?.to_string();
            let title = req_str(args, "title")?.to_string();
            let concepts_arr = args
                .get("concepts")
                .and_then(|v| v.as_array())
                .ok_or_else(|| AppError::Validation("Missing concepts array".into()))?;
            if concepts_arr.is_empty() {
                return Err(AppError::Validation(
                    "concepts array must contain at least 1 concept".into(),
                ));
            }

            let target_lesson = if let Some(existing_id) = opt_str(args, "lessonId") {
                let topic_update = args.get("topicId").map(|v| v.as_str().map(|s| s.to_string()));
                let updated = db.update_lesson(UpdateLessonInput {
                    id: existing_id.clone(),
                    topic_id: topic_update,
                    title: Some(title),
                    description: opt_str(args, "description"),
                    estimated_minutes: args.get("estimatedMinutes").and_then(|v| v.as_i64()),
                    status: None,
                })?;
                for old in db.list_concepts(&existing_id)? {
                    db.delete_concept(&old.id)?;
                }
                updated
            } else {
                db.create_lesson(CreateLessonInput {
                    course_id,
                    topic_id: opt_str(args, "topicId"),
                    title,
                    description: opt_str(args, "description"),
                    estimated_minutes: args.get("estimatedMinutes").and_then(|v| v.as_i64()),
                })?
            };

            let mut saved_concepts = Vec::with_capacity(concepts_arr.len());
            for (idx, item) in concepts_arr.iter().enumerate() {
                let c_title = item
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("Concept {}", idx + 1));

                let slide_deck_json = encode_json_or_string(item.get("slides"))?;
                let question_bank_json = encode_json_or_string(item.get("questionBank"))?;

                let created_c = db.create_concept(CreateConceptInput {
                    lesson_id: target_lesson.id.clone(),
                    title: c_title,
                    teaching_goal: opt_str(item, "teachingGoal"),
                    slide_deck_json,
                    student_prompt_context: opt_str(item, "studentPromptContext"),
                    mentor_prompt_context: opt_str(item, "mentorPromptContext"),
                    question_bank_json,
                })?;
                saved_concepts.push(created_c);
            }

            let desired_status = opt_str(args, "status").unwrap_or_else(|| "ready".into());
            let mut final_lesson = db.update_lesson(UpdateLessonInput {
                id: target_lesson.id.clone(),
                topic_id: None,
                title: None,
                description: None,
                estimated_minutes: args.get("estimatedMinutes").and_then(|v| v.as_i64()),
                status: Some(desired_status),
            })?;
            if let Some(tags) = parse_string_array(args.get("tags")) {
                final_lesson = db.set_lesson_tags(&final_lesson.id, tags)?;
            }

            let rich_concepts: Vec<Value> = saved_concepts.iter().map(concept_to_rich_json).collect();
            Ok((
                json!({
                    "lesson": final_lesson,
                    "concepts": rich_concepts,
                    "authoredBy": "external_mcp",
                    "conceptCount": rich_concepts.len(),
                }),
                true,
            ))
        }

        // --- CONCEPTS, SLIDES & PROMPTS ---
        "list_lesson_concepts" => {
            let lesson_id = req_str(args, "lessonId")?;
            let concepts = db.list_concepts(lesson_id)?;
            let rich: Vec<Value> = concepts.iter().map(concept_to_rich_json).collect();
            Ok((Value::Array(rich), false))
        }
        "create_concept" => {
            let created = db.create_concept(CreateConceptInput {
                lesson_id: req_str(args, "lessonId")?.to_string(),
                title: req_str(args, "title")?.to_string(),
                teaching_goal: opt_str(args, "teachingGoal"),
                slide_deck_json: encode_json_or_string(args.get("slides"))?,
                student_prompt_context: opt_str(args, "studentPromptContext"),
                mentor_prompt_context: opt_str(args, "mentorPromptContext"),
                question_bank_json: encode_json_or_string(args.get("questionBank"))?,
            })?;
            Ok((concept_to_rich_json(&created), true))
        }
        "update_concept" => {
            let updated = db.update_concept(UpdateConceptInput {
                id: req_str(args, "conceptId")?.to_string(),
                title: opt_str(args, "title"),
                teaching_goal: opt_str(args, "teachingGoal"),
                slide_deck_json: encode_json_or_string(args.get("slides"))?,
                student_prompt_context: opt_str(args, "studentPromptContext"),
                mentor_prompt_context: opt_str(args, "mentorPromptContext"),
                question_bank_json: encode_json_or_string(args.get("questionBank"))?,
            })?;
            Ok((concept_to_rich_json(&updated), true))
        }
        "delete_concept" => {
            let concept_id = req_str(args, "conceptId")?;
            db.delete_concept(concept_id)?;
            Ok((json!({ "deleted": true, "conceptId": concept_id }), true))
        }

        _ => Err(AppError::Validation(format!(
            "Unknown External Authoring MCP action '{name}'"
        ))),
    }
}

fn req_str<'a>(args: &'a Value, key: &str) -> AppResult<&'a str> {
    args.get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::Validation(format!("Missing required string parameter '{key}'")))
}

fn opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn slide_deck_schema_doc() -> Value {
    json!({
        "type": "array",
        "items": {
            "type": "object",
            "required": ["title", "visual", "beats", "steps", "narrationScript"],
            "properties": {
                "title": { "type": "string" },
                "subtitle": { "type": "string" },
                "keyTakeaway": { "type": "string" },
                "visual": {
                    "type": "object",
                    "required": ["kind"],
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
                        "caption": { "type": "string" }
                    }
                },
                "beats": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["id", "label", "headline", "explanation", "narration"],
                        "properties": {
                            "id": { "type": "string" },
                            "label": { "type": "string" },
                            "headline": { "type": "string" },
                            "explanation": { "type": "string" },
                            "narration": { "type": "string" },
                            "highlightIds": { "type": "array", "items": { "type": "string" } },
                            "paramPreset": { "type": "object" },
                            "callout": { "type": "string" }
                        }
                    }
                },
                "checkpoint": {
                    "type": "object",
                    "properties": {
                        "prompt": { "type": "string" },
                        "options": { "type": "array", "items": { "type": "string" } },
                        "correctIndex": { "type": "integer" },
                        "explanation": { "type": "string" }
                    }
                },
                "deepDive": {
                    "type": "object",
                    "properties": {
                        "intuition": { "type": "string" },
                        "pitfall": { "type": "string" },
                        "workedExample": { "type": "string" }
                    }
                },
                "steps": { "type": "array", "items": { "type": "string" } },
                "diagramCaption": { "type": "string" },
                "narrationScript": { "type": "string" }
            }
        }
    })
}

fn question_bank_schema_doc() -> Value {
    json!({
        "type": "array",
        "items": {
            "type": "object",
            "required": ["prompt", "marks", "criteria"],
            "properties": {
                "prompt": { "type": "string" },
                "marks": { "type": "integer", "minimum": 1, "maximum": 12 },
                "sourceLabel": { "type": "string" },
                "criteria": {
                    "type": "array",
                    "items": { "type": "string" },
                    "minItems": 1
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_mcp_exposes_single_unified_tool_and_chains_full_course_in_one_batch() {
        let db = Database::open_in_memory().unwrap();

        // Initialize handshake
        let init = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }),
        );
        let init_resp = init.response.unwrap();
        assert_eq!(init_resp["result"]["serverInfo"]["name"], "explainee-authoring");

        // Notification produces no response
        let notif = dispatch_external_mcp_jsonrpc(
            &db,
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
        );
        assert!(notif.response.is_none());

        // Tools list exposes ONE single unified tool (`explainee`) so Claude Desktop asks only ONCE!
        let list = dispatch_external_mcp_jsonrpc(
            &db,
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        );
        let tools = list.response.unwrap()["result"]["tools"]
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0]["name"], "explainee");

        // Execute an ENTIRE course creation (course + topic + note + complete lesson) in ONE single batched tool call!
        let batch_call = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "explainee",
                    "arguments": {
                        "operations": [
                            {
                                "as": "course",
                                "action": "create_course",
                                "params": {
                                    "title": "Organic Chemistry",
                                    "description": "Reaction mechanisms and stereochemistry",
                                    "tags": ["#Chemistry", "Organic", "organic"]
                                }
                            },
                            {
                                "as": "unit",
                                "action": "create_topic",
                                "params": {
                                    "courseId": "$course.id",
                                    "title": "Substitution & Elimination"
                                }
                            },
                            {
                                "action": "add_context_note",
                                "params": {
                                    "courseId": "$course.id",
                                    "filename": "sn2-notes.md",
                                    "content": "# SN2 Reactions\nConcerted backside attack with Walden inversion.",
                                    "assetKind": "notes"
                                }
                            },
                            {
                                "as": "lesson_out",
                                "action": "author_complete_lesson",
                                "params": {
                                    "courseId": "$course.id",
                                    "topicId": "$unit.id",
                                    "title": "Nucleophilic Substitution (SN2)",
                                    "tags": ["Mechanisms", "Paper 2"],
                                    "concepts": [
                                        {
                                            "title": "Backside Attack & Stereochemical Inversion",
                                            "teachingGoal": "Explain why SN2 proceeds in one step and inverts stereochemistry.",
                                            "slides": [{
                                                "title": "Concerted Backside Attack",
                                                "visual": { "kind": "mechanism", "caption": "SN2 pathway", "nodes": [], "edges": [] },
                                                "beats": [{
                                                    "id": "b1",
                                                    "label": "Attack",
                                                    "headline": "Nucleophile approaches opposite the leaving group",
                                                    "explanation": "Overlap occurs with the antibonding C-X orbital.",
                                                    "narration": "In an SN2 reaction, the nucleophile approaches from behind the carbon-halogen bond."
                                                }],
                                                "steps": ["Nucleophile attacks from opposite side"],
                                                "narrationScript": "In an SN2 reaction, bond making and breaking happen together."
                                            }],
                                            "studentPromptContext": "Ask why a carbocation intermediate does not form here.",
                                            "mentorPromptContext": "Nudge learner toward steric hindrance and concerted timing.",
                                            "questionBank": [{
                                                "prompt": "Explain why primary haloalkanes undergo SN2 faster than tertiary ones.",
                                                "marks": 3,
                                                "sourceLabel": "Chem Q1",
                                                "criteria": [
                                                    "Nucleophile attacks from the opposite side of the leaving group",
                                                    "Tertiary carbons have bulky alkyl groups causing steric hindrance",
                                                    "Backside approach is blocked so activation energy is much higher"
                                                ]
                                            }]
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                }
            }),
        );
        assert!(batch_call.mutated);
        let parsed: Value = serde_json::from_str(
            batch_call.response.unwrap()["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(parsed["batch"], true);
        assert_eq!(parsed["completed"], 4);

        let course_id = parsed["results"][0]["result"]["id"].as_str().unwrap();
        let detail = db.get_course_detail(course_id).unwrap();
        assert_eq!(detail.course.tags, vec!["Chemistry", "Organic"]);
        assert_eq!(detail.topics.len(), 1);
        assert_eq!(detail.assets.len(), 1);
        assert_eq!(detail.lessons.len(), 1);
        assert_eq!(detail.lessons[0].topic_id.as_deref(), Some(detail.topics[0].id.as_str()));
        assert_eq!(detail.lessons[0].status, "ready");
        assert_eq!(detail.lessons[0].tags, vec!["Mechanisms", "Paper 2"]);
        assert_eq!(detail.lessons[0].concept_count, 1);

        // Single-action mode via `explainee` also works cleanly
        let list_courses = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "explainee",
                    "arguments": { "action": "list_courses" }
                }
            }),
        );
        assert!(!list_courses.mutated);
        let courses_json: Value = serde_json::from_str(
            list_courses.response.unwrap()["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(courses_json.as_array().unwrap().len(), 1);
    }
}
