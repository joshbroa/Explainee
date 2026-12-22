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

const AUTHORING_GUIDE_MARKDOWN: &str = r#"# Explainee External Authoring MCP Guide

You are connected directly to **Explainee's External Authoring MCP Server** (`explainee-authoring`).
You author Courses, Topics, Tags, Context Vault notes/documents, Lessons, Concepts, Interactive Animated Video Slide Decks, Student/Mentor Prompts, and Exam Mark-Scheme Question Banks **directly yourself** — Explainee's internal AI provider is never invoked by this server.

## Recommended Workflow
1. Call `list_courses` first to check existing courses, or `create_course` (with optional `tags`) to create a new course.
2. Optionally call `create_topic` to organize lessons into syllabus units/topics.
3. Save syllabus notes, summaries, lecture content, or mark-scheme excerpts into the Context Vault using `add_context_note` (for text/Markdown from your conversation/project) or `add_context_file` (for local PDF/PPTX/DOCX/MD/TXT/image files).
4. Create full lessons in a single atomic call via `author_complete_lesson` (recommended!), OR build step-by-step with `create_lesson`, `create_concept`, and `update_concept`.
5. Keep lessons ordered cleanly via `reorder_lessons` and tag courses/lessons via `set_tags`.

## Feynman Pedagogy & Concept Design Rules
- Split each lesson into **2 to 5 focused concepts** (Explainee automatically interleaves Learn -> Teach with a 1-concept delayed recall lag!).
- **`teachingGoal`**: Clear, spoiler-free 1–2 sentence objective describing what the learner should be able to explain in their own words (NEVER put the final answer formula in `teachingGoal`).
- **`studentPromptContext`**: Instructions for the peer Student persona on what misconceptions to probe and how to challenge vague reasoning.
- **`mentorPromptContext`**: Socratic guidance notes for the Teaching Mentor (never quote hidden mark-scheme criteria verbatim).
- **`questionBank`**: Array of 1–3 exam-style questions:
  ```json
  [
    {
      "prompt": "Natural exam-style conceptual or calculation question",
      "marks": 3,
      "sourceLabel": "Course Practice Q1",
      "criteria": [
        "Specific mark-scheme point 1",
        "Specific mark-scheme point 2",
        "Specific mark-scheme point 3"
      ]
    }
  ]
  ```

## Interactive Animated Video Slide Deck (`slides`)
Each concept's `slides` is an array of 1–3 scenes rendered in Explainee's Animated Explainer Video Player (with live word-by-word narrated transcript & KaTeX math).
Every scene has:
- `title`, `subtitle`, `keyTakeaway`, `narrationScript`, `steps` (array of strings)
- `visual`: choose one of **6 interactive visual engines**:
  1. `mechanism`: `{ kind: "mechanism", caption, nodes: [{ id, label, sublabel, detail, role: "source"|"process"|"condition"|"outcome" }], edges: [{ id, from, to, label }] }`
  2. `interactive_graph`: `{ kind: "interactive_graph", caption, xLabel, yLabel, xMin, xMax, yMin, yMax, showFringeStrip?, params: [{ key, label, symbol, unit, min, max, step, defaultValue }], curves: [{ id, label, expression, tone: "primary"|"accent"|"positive"|"caution", dashed? }], markers?: [{ id, xExpr, label }], readoutLabel?, readoutFormula?, readoutUnit? }`
  3. `equation_walkthrough`: `{ kind: "equation_walkthrough", caption, formulaDisplay, terms: [{ id, symbol, name, unit, role, increaseEffect, tone }], workedSubstitution? }`
  4. `compare_matrix`: `{ kind: "compare_matrix", caption, columns: [{ id, title, badge, summary, points: [string], tone }] }`
  5. `timeline_sequence`: `{ kind: "timeline_sequence", caption, stages: [{ id, stepLabel, title, summary, stateBadge, tone }], conservedNote? }`
  6. `layered_anatomy`: `{ kind: "layered_anatomy", caption, layerStyle: "concentric"|"stacked", layers: [{ id, label, sublabel, detail, tone }] }`
- `beats`: 2–5 synchronized narration beats driving the video timeline:
  ```json
  {
    "id": "b1",
    "label": "Short beat label",
    "headline": "On-screen takeaway headline",
    "explanation": "Concise visual caption",
    "narration": "Natural spoken narrator paragraph (words highlight live as spoken!)",
    "highlightIds": ["node-or-term-id"],
    "paramPreset": { "k": 1.2 },
    "callout": "Short badge"
  }
  ```
- Optional `checkpoint`: `{ prompt, options: [4 strings], correctIndex: 0..3, explanation }`
- Optional `deepDive`: `{ intuition, pitfall, workedExample? }`

## Math Formatting (KaTeX)
- Wrap inline LaTeX in `$...$` (e.g. `$d \sin\theta = n\lambda$`, `$\frac{dy}{dx} = nax^{n-1}$`) and display formulas in `formulaDisplay`.
- Inside `narration` (spoken aloud by TTS!), write natural spoken words (e.g. "d times sine theta equals n lambda") instead of raw LaTeX backslashes!
"#;

pub fn list_tool_summaries() -> Vec<ExternalMcpToolSummary> {
    tool_definitions()
        .into_iter()
        .map(|(cat, def)| ExternalMcpToolSummary {
            name: def["name"].as_str().unwrap_or_default().to_string(),
            category: cat.to_string(),
            description: def["description"].as_str().unwrap_or_default().to_string(),
        })
        .collect()
}

fn tool_definitions() -> Vec<(&'static str, Value)> {
    vec![
        (
            "Guide",
            json!({
                "name": "get_authoring_guide",
                "description": "Read Explainee's complete authoring handbook, 6 interactive visual slide engines, KaTeX math conventions, and Feynman mark-scheme format before authoring lessons.",
                "inputSchema": { "type": "object", "properties": {} }
            }),
        ),
        // --- COURSES ---
        (
            "Courses",
            json!({
                "name": "list_courses",
                "description": "List all courses in Explainee with IDs, descriptions, tags, topic/lesson/concept/asset counts.",
                "inputSchema": { "type": "object", "properties": {} }
            }),
        ),
        (
            "Courses",
            json!({
                "name": "get_course_detail",
                "description": "Inspect a full course including its metadata, tags, ordered topics, ordered lessons, and Context Vault assets.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "courseId": { "type": "string" } },
                    "required": ["courseId"]
                }
            }),
        ),
        (
            "Courses",
            json!({
                "name": "create_course",
                "description": "Create a new Explainee course with title, description, optional hex accentColor, and optional tags array.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "Course title (1-120 chars)" },
                        "description": { "type": "string" },
                        "accentColor": { "type": "string", "description": "Optional hex color like #2563EB" },
                        "tags": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["title"]
                }
            }),
        ),
        (
            "Courses",
            json!({
                "name": "update_course",
                "description": "Update an existing course's title, description, accentColor, and/or tags.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "accentColor": { "type": "string" },
                        "tags": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["courseId"]
                }
            }),
        ),
        (
            "Courses",
            json!({
                "name": "delete_course",
                "description": "Permanently delete a course along with its topics, lessons, concepts, and Context Vault assets.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "courseId": { "type": "string" } },
                    "required": ["courseId"]
                }
            }),
        ),
        // --- TOPICS & TAGS ---
        (
            "Topics & Tags",
            json!({
                "name": "create_topic",
                "description": "Create an optional syllabus topic/unit inside a course to group related lessons.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "title": { "type": "string" },
                        "description": { "type": "string" }
                    },
                    "required": ["courseId", "title"]
                }
            }),
        ),
        (
            "Topics & Tags",
            json!({
                "name": "update_topic",
                "description": "Rename or update the description of a topic inside a course.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "topicId": { "type": "string" },
                        "title": { "type": "string" },
                        "description": { "type": "string" }
                    },
                    "required": ["topicId"]
                }
            }),
        ),
        (
            "Topics & Tags",
            json!({
                "name": "delete_topic",
                "description": "Delete a topic (lessons in the topic are kept as ungrouped lessons in the course).",
                "inputSchema": {
                    "type": "object",
                    "properties": { "topicId": { "type": "string" } },
                    "required": ["topicId"]
                }
            }),
        ),
        (
            "Topics & Tags",
            json!({
                "name": "set_tags",
                "description": "Set searchable tags on a course or lesson (e.g. ['A-Level', 'Physics', 'Paper 1']).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "targetType": { "type": "string", "enum": ["course", "lesson"] },
                        "targetId": { "type": "string" },
                        "tags": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["targetType", "targetId", "tags"]
                }
            }),
        ),
        // --- CONTEXT VAULT ---
        (
            "Context Vault",
            json!({
                "name": "list_context_assets",
                "description": "List all Context Vault notes, PDFs, slides, and past papers stored on a course (and optionally filtered to a lesson).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "lessonId": { "type": "string" }
                    },
                    "required": ["courseId"]
                }
            }),
        ),
        (
            "Context Vault",
            json!({
                "name": "read_context_asset",
                "description": "Read extracted page/slide text excerpts from a Context Vault asset.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "assetId": { "type": "string" },
                        "maxPages": { "type": "integer", "description": "Maximum pages/sections to return (default 15)" }
                    },
                    "required": ["assetId"]
                }
            }),
        ),
        (
            "Context Vault",
            json!({
                "name": "add_context_note",
                "description": "Add Markdown or plain-text course notes, syllabus specs, lecture summaries, or past-paper mark schemes directly into Explainee's Context Vault.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "lessonId": { "type": "string", "description": "Optional lesson ID if scoped to one lesson" },
                        "filename": { "type": "string", "description": "Filename such as 'optics-syllabus.md' or 'paper1-markscheme.txt'" },
                        "content": { "type": "string", "description": "Full UTF-8 text or Markdown content to store" },
                        "assetKind": { "type": "string", "enum": ["notes", "document", "slides", "past_paper"] }
                    },
                    "required": ["courseId", "filename", "content"]
                }
            }),
        ),
        (
            "Context Vault",
            json!({
                "name": "add_context_file",
                "description": "Ingest a local file from disk (PDF, PPTX, DOCX, MD, TXT, PNG/JPG) into a course or lesson Context Vault.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "lessonId": { "type": "string" },
                        "filePath": { "type": "string", "description": "Absolute local file path on disk" },
                        "assetKind": { "type": "string", "enum": ["document", "slides", "past_paper", "image", "notes"] }
                    },
                    "required": ["courseId", "filePath"]
                }
            }),
        ),
        (
            "Context Vault",
            json!({
                "name": "delete_context_asset",
                "description": "Delete a Context Vault asset from the course/lesson and remove its local stored copy.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "assetId": { "type": "string" } },
                    "required": ["assetId"]
                }
            }),
        ),
        // --- LESSONS ---
        (
            "Lessons",
            json!({
                "name": "create_lesson",
                "description": "Create a new empty/draft lesson inside a course (optionally under a topicId, with tags and estimatedMinutes).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "topicId": { "type": "string" },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "estimatedMinutes": { "type": "integer" },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "status": { "type": "string", "enum": ["draft", "ready"] }
                    },
                    "required": ["courseId", "title"]
                }
            }),
        ),
        (
            "Lessons",
            json!({
                "name": "update_lesson",
                "description": "Update an existing lesson's title, description, topicId (null to ungroup), estimatedMinutes, tags, or status.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "lessonId": { "type": "string" },
                        "topicId": { "type": ["string", "null"] },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "estimatedMinutes": { "type": "integer" },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "status": { "type": "string", "enum": ["draft", "ready", "in_progress", "completed"] }
                    },
                    "required": ["lessonId"]
                }
            }),
        ),
        (
            "Lessons",
            json!({
                "name": "delete_lesson",
                "description": "Delete a lesson and its concepts.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "lessonId": { "type": "string" } },
                    "required": ["lessonId"]
                }
            }),
        ),
        (
            "Lessons",
            json!({
                "name": "reorder_lessons",
                "description": "Set the exact display order of lessons inside a course by providing an ordered list of lessonIds.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "lessonIds": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["courseId", "lessonIds"]
                }
            }),
        ),
        (
            "Lessons",
            json!({
                "name": "author_complete_lesson",
                "description": "Author a complete ready-to-play lesson (creating a new lesson or replacing concepts on an existing lessonId) along with all ordered concepts, animated interactive slide decks, student/mentor prompts, and mark-scheme question banks in ONE atomic call. Uses YOUR authored content directly — never calls Explainee's internal LLM.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "courseId": { "type": "string" },
                        "topicId": { "type": "string" },
                        "lessonId": { "type": "string", "description": "Optional existing lessonId to overwrite/populate; omit to create a new lesson" },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "estimatedMinutes": { "type": "integer" },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "status": { "type": "string", "enum": ["ready", "draft"], "description": "Defaults to 'ready'" },
                        "concepts": {
                            "type": "array",
                            "description": "Ordered array of 1-6 concepts",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "title": { "type": "string" },
                                    "teachingGoal": { "type": "string" },
                                    "slides": { "type": "array", "description": "Array of interactive animated scenes (see get_authoring_guide)" },
                                    "studentPromptContext": { "type": "string" },
                                    "mentorPromptContext": { "type": "string" },
                                    "questionBank": {
                                        "type": "array",
                                        "items": {
                                            "type": "object",
                                            "properties": {
                                                "prompt": { "type": "string" },
                                                "marks": { "type": "integer" },
                                                "sourceLabel": { "type": "string" },
                                                "criteria": { "type": "array", "items": { "type": "string" } }
                                            },
                                            "required": ["prompt", "marks", "criteria"]
                                        }
                                    }
                                },
                                "required": ["title", "teachingGoal", "slides"]
                            }
                        }
                    },
                    "required": ["courseId", "title", "concepts"]
                }
            }),
        ),
        // --- CONCEPTS, SLIDES & PROMPTS ---
        (
            "Concepts & Slides",
            json!({
                "name": "list_lesson_concepts",
                "description": "List all ordered concepts inside a lesson, including parsed slide decks, teaching goals, student/mentor prompts, and question banks.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "lessonId": { "type": "string" } },
                    "required": ["lessonId"]
                }
            }),
        ),
        (
            "Concepts & Slides",
            json!({
                "name": "create_concept",
                "description": "Add a single concept to a lesson with its teachingGoal, slides array, studentPromptContext, mentorPromptContext, and questionBank.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "lessonId": { "type": "string" },
                        "title": { "type": "string" },
                        "teachingGoal": { "type": "string" },
                        "slides": { "type": "array" },
                        "studentPromptContext": { "type": "string" },
                        "mentorPromptContext": { "type": "string" },
                        "questionBank": { "type": "array" }
                    },
                    "required": ["lessonId", "title"]
                }
            }),
        ),
        (
            "Concepts & Slides",
            json!({
                "name": "update_concept",
                "description": "Update any combination of title, teachingGoal, slides deck, studentPromptContext, mentorPromptContext, or questionBank on an existing concept.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "conceptId": { "type": "string" },
                        "title": { "type": "string" },
                        "teachingGoal": { "type": "string" },
                        "slides": { "type": "array" },
                        "studentPromptContext": { "type": "string" },
                        "mentorPromptContext": { "type": "string" },
                        "questionBank": { "type": "array" }
                    },
                    "required": ["conceptId"]
                }
            }),
        ),
        (
            "Concepts & Slides",
            json!({
                "name": "delete_concept",
                "description": "Delete a concept from its lesson.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "conceptId": { "type": "string" } },
                    "required": ["conceptId"]
                }
            }),
        ),
    ]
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
            // Validate JSON string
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
                        "instructions": "Explainee External Authoring MCP Server. Author courses, topics, tags, Context Vault notes/files, lessons, concepts, animated interactive slide decks, student/mentor prompts, and exam mark-scheme question banks directly yourself. Call get_authoring_guide first for the exact slide visual engine & Feynman pedagogy schema. This server is completely isolated from Explainee's internal AI provider."
                    }
                })),
                mutated: false,
            }
        }
        "ping" => ExternalMcpDispatchResult {
            response: Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
            mutated: false,
        },
        "tools/list" => {
            let tools: Vec<Value> = tool_definitions().into_iter().map(|(_, d)| d).collect();
            ExternalMcpDispatchResult {
                response: Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "tools": tools }
                })),
                mutated: false,
            }
        }
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match execute_external_tool(db, name, &args) {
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
                            "description": "Design and author a complete Explainee course (topics, Context Vault syllabus notes, ordered lessons, animated slides, prompts, and mark schemes) from your project context.",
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
                                        "Using the Explainee Authoring MCP tools, build a complete '{title}' course calibrated to {board} standards ({count} lessons):\n\
                                        1. Call `get_authoring_guide` first so every slide deck uses Explainee's 6 visual engines, KaTeX math, spoken narration beats, and spoiler-free Feynman mark schemes.\n\
                                        2. Call `create_course` with clear metadata and relevant `tags`.\n\
                                        3. Save our key syllabus notes, definitions, and reference summaries into the course Context Vault using `add_context_note`.\n\
                                        4. Group the syllabus into clean units with `create_topic`.\n\
                                        5. Author all {count} lessons directly using `author_complete_lesson` (2-4 concepts per lesson, rich interactive visuals, natural Student/Mentor prompts, and mark-scheme question banks)."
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
                                        "Author a complete ready-to-play lesson titled '{title}' inside Explainee course `{course_id}`:\n\
                                        1. Call `get_authoring_guide` and `get_course_detail` for `{course_id}`.\n\
                                        2. Call `author_complete_lesson` with 3 well-structured concepts, varied interactive visual slide engines, spoken beat narration, spoiler-free teaching goals, Student/Mentor prompts, and 3-4 mark exam questions."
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

fn execute_external_tool(db: &Database, name: &str, args: &Value) -> AppResult<(Value, bool)> {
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
                // Replace existing concepts cleanly so re-authoring is idempotent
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
            "Unknown External Authoring MCP tool '{name}'"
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
    fn external_mcp_authors_full_course_tags_context_and_lesson_without_internal_llm() {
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

        // Tools list exposes all 24 authoring tools
        let list = dispatch_external_mcp_jsonrpc(
            &db,
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        );
        let tools = list.response.unwrap()["result"]["tools"]
            .as_array()
            .unwrap()
            .len();
        assert_eq!(tools, 24);

        // Create course with tags
        let create_course = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "create_course",
                    "arguments": {
                        "title": "Organic Chemistry",
                        "description": "Reaction mechanisms and stereochemistry",
                        "tags": ["#Chemistry", "Organic", "organic"]
                    }
                }
            }),
        );
        assert!(create_course.mutated);
        let course_json: Value = serde_json::from_str(
            create_course.response.unwrap()["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        let course_id = course_json["id"].as_str().unwrap().to_string();
        assert_eq!(course_json["tags"], json!(["Chemistry", "Organic"]));

        // Add Context Vault note directly from external AI context
        let note_res = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "add_context_note",
                    "arguments": {
                        "courseId": course_id,
                        "filename": "sn2-notes.md",
                        "content": "# SN2 Reactions\nConcerted backside attack with Walden inversion.",
                        "assetKind": "notes"
                    }
                }
            }),
        );
        assert!(note_res.mutated);

        // Author a complete lesson in one call with slides, prompts, tags & mark scheme
        let lesson_res = dispatch_external_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "author_complete_lesson",
                    "arguments": {
                        "courseId": course_id,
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
            }),
        );
        assert!(lesson_res.mutated);
        let authored: Value = serde_json::from_str(
            lesson_res.response.unwrap()["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(authored["lesson"]["status"], "ready");
        assert_eq!(authored["lesson"]["tags"], json!(["Mechanisms", "Paper 2"]));
        assert_eq!(authored["conceptCount"], 1);

        // Verify persisted cleanly in SQLite
        let detail = db.get_course_detail(&course_id).unwrap();
        assert_eq!(detail.assets.len(), 1);
        assert_eq!(detail.lessons.len(), 1);
        assert_eq!(detail.lessons[0].concept_count, 1);
    }
}
