use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::{Json, Router};
use chrono::Utc;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex, RwLock};

use crate::db::Database;
use crate::error::AppResult;
use crate::external_mcp::protocol::{dispatch_external_mcp_jsonrpc, list_tool_summaries};
use crate::external_mcp::{
    resolve_stdio_binary_path, ExternalMcpStatus, UpdateExternalMcpConfigInput,
};

type MutationCallback = Arc<dyn Fn() + Send + Sync>;

struct RunningExternalServer {
    port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
struct ExternalHttpState {
    db: Arc<Database>,
    requests_handled: Arc<AtomicU64>,
    last_activity_at: Arc<RwLock<Option<String>>>,
    on_mutation: Arc<RwLock<Option<MutationCallback>>>,
}

/// Completely separate MCP server dedicated exclusively to external desktop AI apps
/// (Claude Desktop, ChatGPT Desktop, Cursor, Windsurf, Codex, VS Code, etc.).
/// Never shares state, ports, or tokens with Explainee's internal `EmbeddedMcpManager`.
pub struct ExternalMcpManager {
    db: Arc<Database>,
    running: Mutex<Option<RunningExternalServer>>,
    bind_error: RwLock<Option<String>>,
    requests_handled: Arc<AtomicU64>,
    last_activity_at: Arc<RwLock<Option<String>>>,
    on_mutation: Arc<RwLock<Option<MutationCallback>>>,
}

impl ExternalMcpManager {
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db,
            running: Mutex::new(None),
            bind_error: RwLock::new(None),
            requests_handled: Arc::new(AtomicU64::new(0)),
            last_activity_at: Arc::new(RwLock::new(None)),
            on_mutation: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn set_mutation_callback(&self, cb: MutationCallback) {
        *self.on_mutation.write().await = Some(cb);
    }

    /// Starts the dedicated Streamable HTTP server if enabled in `external_mcp_config`.
    pub async fn sync_with_db_config(&self) -> AppResult<ExternalMcpStatus> {
        let cfg = self.db.get_external_mcp_config()?;
        if !cfg.enabled {
            self.stop().await;
            *self.bind_error.write().await = None;
            return self.status().await;
        }

        // If already running on the exact requested port, keep it alive
        {
            let guard = self.running.lock().await;
            if let Some(ref srv) = *guard {
                if srv.port == cfg.port {
                    drop(guard);
                    return self.status().await;
                }
            }
        }

        self.restart_on_port(cfg.port).await;
        self.status().await
    }

    async fn restart_on_port(&self, port: u16) {
        self.stop().await;
        let bind_addr = format!("127.0.0.1:{port}");
        match TcpListener::bind(&bind_addr).await {
            Ok(listener) => {
                let state = ExternalHttpState {
                    db: Arc::clone(&self.db),
                    requests_handled: Arc::clone(&self.requests_handled),
                    last_activity_at: Arc::clone(&self.last_activity_at),
                    on_mutation: Arc::clone(&self.on_mutation),
                };

                let app = Router::new()
                    .route("/mcp", any(external_mcp_http_handler))
                    .route("/health", any(external_mcp_health_handler))
                    .with_state(state);

                let (tx, rx) = oneshot::channel::<()>();
                tokio::spawn(async move {
                    let _ = axum::serve(listener, app)
                        .with_graceful_shutdown(async move {
                            let _ = rx.await;
                        })
                        .await;
                });

                *self.running.lock().await = Some(RunningExternalServer {
                    port,
                    shutdown_tx: Some(tx),
                });
                *self.bind_error.write().await = None;
            }
            Err(err) => {
                *self.bind_error.write().await = Some(format!(
                    "Could not bind http://{bind_addr}/mcp ({err}). Choose another port in Settings."
                ));
            }
        }
    }

    pub async fn stop(&self) {
        let mut guard = self.running.lock().await;
        if let Some(mut srv) = guard.take() {
            if let Some(tx) = srv.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
    }

    pub async fn update_config(
        &self,
        input: UpdateExternalMcpConfigInput,
    ) -> AppResult<ExternalMcpStatus> {
        let _ = self
            .db
            .update_external_mcp_config(input.enabled, input.port, input.require_auth)?;
        self.sync_with_db_config().await
    }

    pub async fn rotate_token(&self) -> AppResult<ExternalMcpStatus> {
        let _ = self.db.rotate_external_mcp_token()?;
        self.status().await
    }

    pub async fn status(&self) -> AppResult<ExternalMcpStatus> {
        let cfg = self.db.get_external_mcp_config()?;
        let guard = self.running.lock().await;
        let active_port = guard.as_ref().map(|s| s.port).unwrap_or(cfg.port);
        let is_running = guard.is_some();
        drop(guard);

        let (stdio_path, stdio_exists) = resolve_stdio_binary_path();
        let bind_error = self.bind_error.read().await.clone();
        let last_activity_at = self.last_activity_at.read().await.clone();

        Ok(ExternalMcpStatus {
            enabled: cfg.enabled,
            running: is_running,
            port: active_port,
            endpoint_url: format!("http://127.0.0.1:{active_port}/mcp"),
            bearer_token: cfg.bearer_token,
            require_auth: cfg.require_auth,
            stdio_command: stdio_path.to_string_lossy().into_owned(),
            stdio_binary_exists: stdio_exists,
            data_dir: self.db.app_data_dir().to_string_lossy().into_owned(),
            requests_handled: self.requests_handled.load(Ordering::Relaxed),
            last_activity_at,
            bind_error,
            tools: list_tool_summaries(),
        })
    }
}

fn with_cors_headers(mut resp: Response) -> Response {
    let headers = resp.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, DELETE, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, Accept, Mcp-Session-Id"),
    );
    resp
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn verify_bearer_auth(headers: &HeaderMap, expected_token: &str, require_auth: bool) -> bool {
    if !require_auth {
        return true;
    }
    let provided = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .trim();
    let expected = format!("Bearer {expected_token}");
    constant_time_eq(provided.as_bytes(), expected.as_bytes())
}

async fn external_mcp_health_handler(State(state): State<ExternalHttpState>) -> Response {
    let count = state.requests_handled.load(Ordering::Relaxed);
    with_cors_headers(
        Json(json!({
            "ok": true,
            "server": "explainee-authoring",
            "version": env!("CARGO_PKG_VERSION"),
            "requestsHandled": count
        }))
        .into_response(),
    )
}

async fn external_mcp_http_handler(
    State(state): State<ExternalHttpState>,
    method: axum::http::Method,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    if method == axum::http::Method::OPTIONS {
        return with_cors_headers(StatusCode::NO_CONTENT.into_response());
    }

    let cfg = match state.db.get_external_mcp_config() {
        Ok(c) => c,
        Err(err) => {
            return with_cors_headers(
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": err.to_string() })),
                )
                    .into_response(),
            );
        }
    };

    if !verify_bearer_auth(&headers, &cfg.bearer_token, cfg.require_auth) {
        return with_cors_headers(
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32001, "message": "Unauthorized: invalid or missing Bearer token" }
                })),
            )
                .into_response(),
        );
    }

    if method == axum::http::Method::DELETE {
        return with_cors_headers(StatusCode::NO_CONTENT.into_response());
    }

    if method == axum::http::Method::GET {
        return with_cors_headers(
            Json(json!({
                "server": "explainee-authoring",
                "transport": "streamable-http",
                "protocolVersion": "2025-03-26",
                "version": env!("CARGO_PKG_VERSION")
            }))
            .into_response(),
        );
    }

    if method != axum::http::Method::POST {
        return with_cors_headers(StatusCode::METHOD_NOT_ALLOWED.into_response());
    }

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(err) => {
            return with_cors_headers(
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({
                        "jsonrpc": "2.0",
                        "id": null,
                        "error": { "code": -32700, "message": format!("Parse error: {err}") }
                    })),
                )
                    .into_response(),
            );
        }
    };

    state.requests_handled.fetch_add(1, Ordering::Relaxed);
    *state.last_activity_at.write().await = Some(Utc::now().to_rfc3339());

    // Handle both single JSON-RPC object and JSON-RPC batch arrays per MCP Streamable HTTP spec
    let mut any_mutated = false;
    let resp = if let Some(batch) = payload.as_array() {
        let mut responses = Vec::new();
        for item in batch {
            let res = dispatch_external_mcp_jsonrpc(&state.db, item.clone());
            if res.mutated {
                any_mutated = true;
            }
            if let Some(r) = res.response {
                responses.push(r);
            }
        }
        if responses.is_empty() {
            StatusCode::ACCEPTED.into_response()
        } else {
            Json(Value::Array(responses)).into_response()
        }
    } else {
        let res = dispatch_external_mcp_jsonrpc(&state.db, payload);
        any_mutated = res.mutated;
        match res.response {
            Some(r) => Json(r).into_response(),
            None => StatusCode::ACCEPTED.into_response(),
        }
    };

    if any_mutated {
        if let Some(cb) = state.on_mutation.read().await.as_ref() {
            cb();
        }
    }

    with_cors_headers(resp)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn external_http_server_enforces_auth_and_runs_isolated_from_internal_mcp() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let cfg = db.update_external_mcp_config(Some(true), Some(18429), Some(true)).unwrap();
        let manager = ExternalMcpManager::new(Arc::clone(&db));
        let st = manager.sync_with_db_config().await.unwrap();
        assert!(st.running);
        assert_eq!(st.endpoint_url, "http://127.0.0.1:18429/mcp");

        let client = reqwest::Client::new();
        // Missing token -> 401
        let unauth = client
            .post(&st.endpoint_url)
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), reqwest::StatusCode::UNAUTHORIZED);

        // Valid bearer token -> 200
        let ok = client
            .post(&st.endpoint_url)
            .header("Authorization", format!("Bearer {}", cfg.bearer_token))
            .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), reqwest::StatusCode::OK);
        let body: Value = ok.json().await.unwrap();
        assert_eq!(body["result"]["tools"].as_array().unwrap().len(), 1);
        assert_eq!(body["result"]["tools"][0]["name"], "explainee");

        manager.stop().await;
    }
}
