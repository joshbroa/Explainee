use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{CreateConceptInput, UpdateConceptInput};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub running: bool,
    pub endpoint_url: Option<String>,
    pub tools: Vec<String>,
}

struct RunningServer {
    endpoint_url: String,
    bearer_token: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

pub struct EmbeddedMcpManager {
    db: Arc<Database>,
    state: Mutex<Option<RunningServer>>,
}

#[derive(Clone)]
struct HttpMcpState {
    db: Arc<Database>,
    bearer_token: String,
}

const EXPOSED_TOOLS: &[&str] = &[
    "list_course_context",
    "read_context_excerpt",
    "list_course_lessons",
    "save_lesson_concepts",
    "save_animated_slide_deck",
    "save_agent_prompts",
];

impl EmbeddedMcpManager {
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db,
            state: Mutex::new(None),
        }
    }

    pub async fn status(&self) -> McpServerStatus {
        let guard = self.state.lock().await;
        McpServerStatus {
            running: guard.is_some(),
            endpoint_url: guard.as_ref().map(|s| s.endpoint_url.clone()),
            tools: EXPOSED_TOOLS.iter().map(|s| (*s).to_string()).collect(),
        }
    }

    /// Starts the local Streamable HTTP MCP server bound strictly to 127.0.0.1 with a random per-session Bearer token.
    pub async fn ensure_started(&self) -> AppResult<(String, String)> {
        let mut guard = self.state.lock().await;
        if let Some(existing) = guard.as_ref() {
            return Ok((existing.endpoint_url.clone(), existing.bearer_token.clone()));
        }

        let bearer_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| AppError::State(format!("Failed to bind local MCP listener: {e}")))?;
        let addr: SocketAddr = listener
            .local_addr()
            .map_err(|e| AppError::State(format!("Failed to inspect MCP socket address: {e}")))?;
        let endpoint_url = format!("http://127.0.0.1:{}/mcp", addr.port());

        let http_state = HttpMcpState {
            db: Arc::clone(&self.db),
            bearer_token: bearer_token.clone(),
        };

        let app = Router::new()
            .route("/mcp", post(mcp_http_handler))
            .with_state(http_state);

        let (tx, rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = rx.await;
                })
                .await;
        });

        *guard = Some(RunningServer {
            endpoint_url: endpoint_url.clone(),
            bearer_token: bearer_token.clone(),
            shutdown_tx: Some(tx),
        });

        Ok((endpoint_url, bearer_token))
    }

    pub async fn stop(&self) {
        let mut guard = self.state.lock().await;
        if let Some(mut running) = guard.take() {
            if let Some(tx) = running.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
    }

    pub async fn build_cli_mcp_config(&self) -> AppResult<Value> {
        let (endpoint_url, bearer_token) = self.ensure_started().await?;
        Ok(json!({
            "mcpServers": {
                "explainee": {
                    "type": "http",
                    "url": endpoint_url,
                    "headers": {
                        "Authorization": format!("Bearer {bearer_token}")
                    }
                }
            }
        }))
    }
}

async fn mcp_http_handler(
    State(state): State<HttpMcpState>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    let expected = format!("Bearer {}", state.bearer_token);
    let provided = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();

    if provided != expected {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let response = dispatch_mcp_jsonrpc(&state.db, payload);
    Ok(Json(response))
}

/// Pure JSON-RPC 2.0 MCP dispatcher implementing initialize, tools/list, and all 6 scoped Explainee tools.
pub fn dispatch_mcp_jsonrpc(db: &Database, req: Value) -> Value {
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "explainee-embedded-mcp", "version": env!("CARGO_PKG_VERSION") }
            }
        }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "tools": [
                    {
                        "name": "list_course_context",
                        "description": "List uploaded Context Vault files for a course (and optionally a lesson)",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "courseId": { "type": "string" },
                                "lessonId": { "type": "string" }
                            },
                            "required": ["courseId"]
                        }
                    },
                    {
                        "name": "read_context_excerpt",
                        "description": "Read extracted page/slide text from a Context Vault asset",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "assetId": { "type": "string" },
                                "maxPages": { "type": "integer" }
                            },
                            "required": ["assetId"]
                        }
                    },
                    {
                        "name": "list_course_lessons",
                        "description": "List all topics and ordered lessons inside a course",
                        "inputSchema": {
                            "type": "object",
                            "properties": { "courseId": { "type": "string" } },
                            "required": ["courseId"]
                        }
                    },
                    {
                        "name": "save_lesson_concepts",
                        "description": "Create or replace ordered concepts for a lesson",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "lessonId": { "type": "string" },
                                "concepts": { "type": "array" }
                            },
                            "required": ["lessonId", "concepts"]
                        }
                    },
                    {
                        "name": "save_animated_slide_deck",
                        "description": "Save structured animated slide deck JSON onto a concept",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "conceptId": { "type": "string" },
                                "slides": { "type": "array" }
                            },
                            "required": ["conceptId", "slides"]
                        }
                    },
                    {
                        "name": "save_agent_prompts",
                        "description": "Save spoiler-free teaching goal, student/mentor prompt context, and question bank onto a concept",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "conceptId": { "type": "string" },
                                "teachingGoal": { "type": "string" },
                                "studentPromptContext": { "type": "string" },
                                "mentorPromptContext": { "type": "string" },
                                "questionBank": { "type": "array" }
                            },
                            "required": ["conceptId"]
                        }
                    }
                ]
            }
        }),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match execute_mcp_tool(db, name, &args) {
                Ok(data) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{
                            "type": "text",
                            "text": serde_json::to_string(&data).unwrap_or_else(|_| "{}".into())
                        }]
                    }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32000, "message": err.to_string() }
                }),
            }
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method '{method}' not found") }
        }),
    }
}

fn execute_mcp_tool(db: &Database, name: &str, args: &Value) -> AppResult<Value> {
    match name {
        "list_course_context" => {
            let course_id = args["courseId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing courseId".into()))?;
            let lesson_id = args.get("lessonId").and_then(|v| v.as_str());
            let assets = db.list_context_assets(course_id, lesson_id, true)?;
            Ok(serde_json::to_value(assets)?)
        }
        "read_context_excerpt" => {
            let asset_id = args["assetId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing assetId".into()))?;
            let max_pages = args
                .get("maxPages")
                .and_then(|v| v.as_u64())
                .unwrap_or(10) as usize;
            let mut preview = db.get_context_asset_preview(asset_id)?;
            preview.pages.truncate(max_pages);
            Ok(serde_json::to_value(preview)?)
        }
        "list_course_lessons" => {
            let course_id = args["courseId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing courseId".into()))?;
            let detail = db.get_course_detail(course_id)?;
            Ok(json!({
                "course": detail.course,
                "topics": detail.topics,
                "lessons": detail.lessons,
            }))
        }
        "save_lesson_concepts" => {
            let lesson_id = args["lessonId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing lessonId".into()))?;
            let items = args["concepts"]
                .as_array()
                .ok_or_else(|| AppError::Validation("Missing concepts array".into()))?;
            let mut saved = Vec::new();
            for item in items {
                let title = item["title"]
                    .as_str()
                    .ok_or_else(|| AppError::Validation("Concept missing title".into()))?;
                let created = db.create_concept(CreateConceptInput {
                    lesson_id: lesson_id.to_string(),
                    title: title.to_string(),
                    teaching_goal: item["teachingGoal"].as_str().map(|s| s.to_string()),
                    slide_deck_json: item.get("slides").map(|s| s.to_string()),
                    student_prompt_context: item["studentPromptContext"]
                        .as_str()
                        .map(|s| s.to_string()),
                    mentor_prompt_context: item["mentorPromptContext"]
                        .as_str()
                        .map(|s| s.to_string()),
                    question_bank_json: item.get("questionBank").map(|q| q.to_string()),
                })?;
                saved.push(created);
            }
            Ok(serde_json::to_value(saved)?)
        }
        "save_animated_slide_deck" => {
            let concept_id = args["conceptId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing conceptId".into()))?;
            let slides = args
                .get("slides")
                .ok_or_else(|| AppError::Validation("Missing slides".into()))?;
            let updated = db.update_concept(UpdateConceptInput {
                id: concept_id.to_string(),
                title: None,
                teaching_goal: None,
                slide_deck_json: Some(serde_json::to_string(slides)?),
                student_prompt_context: None,
                mentor_prompt_context: None,
                question_bank_json: None,
            })?;
            Ok(serde_json::to_value(updated)?)
        }
        "save_agent_prompts" => {
            let concept_id = args["conceptId"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing conceptId".into()))?;
            let updated = db.update_concept(UpdateConceptInput {
                id: concept_id.to_string(),
                title: None,
                teaching_goal: args["teachingGoal"].as_str().map(|s| s.to_string()),
                slide_deck_json: None,
                student_prompt_context: args["studentPromptContext"]
                    .as_str()
                    .map(|s| s.to_string()),
                mentor_prompt_context: args["mentorPromptContext"]
                    .as_str()
                    .map(|s| s.to_string()),
                question_bank_json: args.get("questionBank").map(|q| q.to_string()),
            })?;
            Ok(serde_json::to_value(updated)?)
        }
        _ => Err(AppError::Validation(format!("Unknown MCP tool '{name}'"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AddContextAssetBytesInput, CreateCourseInput, CreateLessonInput};

    #[tokio::test]
    async fn embedded_mcp_exposes_all_six_tools_and_enforces_bearer_auth() {
        let db = Arc::new(Database::open_in_memory().unwrap());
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
                title: "Diffraction Gratings".into(),
                description: None,
                estimated_minutes: Some(15),
            })
            .unwrap();
        let asset = db
            .add_context_asset_bytes(AddContextAssetBytesInput {
                course_id: course.id.clone(),
                lesson_id: None,
                filename: "diffraction.md".into(),
                bytes: b"d sin(theta) = n lambda".to_vec(),
                asset_kind: Some("notes".into()),
            })
            .unwrap();

        let mgr = EmbeddedMcpManager::new(Arc::clone(&db));
        let (url, token) = mgr.ensure_started().await.unwrap();
        assert!(url.starts_with("http://127.0.0.1:"));

        let client = reqwest::Client::new();

        // 1) Reject missing auth token
        let unauth = client
            .post(&url)
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 2) List tools with valid bearer token
        let list_resp: Value = client
            .post(&url)
            .bearer_auth(&token)
            .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list_resp["result"]["tools"].as_array().unwrap().len(), 6);

        // 3) Read context excerpt & save concepts via MCP
        let excerpt_resp = dispatch_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "read_context_excerpt",
                    "arguments": { "assetId": asset.id }
                }
            }),
        );
        assert!(excerpt_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("d sin(theta)"));

        let save_resp = dispatch_mcp_jsonrpc(
            &db,
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "save_lesson_concepts",
                    "arguments": {
                        "lessonId": lesson.id,
                        "concepts": [{
                            "title": "Grating Equation",
                            "teachingGoal": "Explain how slit spacing governs constructive maxima"
                        }]
                    }
                }
            }),
        );
        assert!(save_resp.get("error").is_none());
        assert_eq!(db.list_concepts(&lesson.id).unwrap().len(), 1);

        mgr.stop().await;
    }
}
