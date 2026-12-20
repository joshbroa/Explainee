use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderValue, Method, Response, StatusCode};
use axum::routing::any;
use axum::Router;
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

#[derive(Clone)]
struct ProxyState {
    cache_dir: PathBuf,
    client: reqwest::Client,
}

pub struct KokoroProxyManager {
    cache_dir: PathBuf,
    base_url: Mutex<Option<String>>,
}

impl KokoroProxyManager {
    pub fn new(cache_dir: PathBuf) -> Self {
        Self {
            cache_dir,
            base_url: Mutex::new(None),
        }
    }

    /// Lazily starts a local 127.0.0.1 HTTP server that downloads & permanently caches
    /// Kokoro-82M HuggingFace model/voice files on disk so WebView2 never hits CORS,
    /// redirect, or CacheStorage quota failures.
    pub async fn ensure_started(&self) -> AppResult<String> {
        let mut guard = self.base_url.lock().await;
        if let Some(ref existing) = *guard {
            return Ok(existing.clone());
        }

        tokio::fs::create_dir_all(&self.cache_dir).await?;

        let client = reqwest::Client::builder()
            .user_agent("Explainee-Desktop/0.1 (Kokoro-82M Local Cache)")
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| AppError::State(format!("Failed to initialize HTTP client: {e}")))?;

        let state = ProxyState {
            cache_dir: self.cache_dir.clone(),
            client,
        };

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| AppError::State(format!("Failed to bind Kokoro asset proxy: {e}")))?;
        let addr: SocketAddr = listener
            .local_addr()
            .map_err(|e| AppError::State(format!("Failed to inspect Kokoro proxy addr: {e}")))?;
        let url = format!("http://127.0.0.1:{}", addr.port());

        let app = Router::new()
            .route("/hf/{*path}", any(handle_hf_asset))
            .with_state(state);

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        *guard = Some(url.clone());
        Ok(url)
    }
}

fn sanitize_relative_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim_start_matches('/');
    // Scope strictly to the Kokoro-82M ONNX repo for safety
    if !trimmed.starts_with("onnx-community/Kokoro-82M-v1.0-ONNX/") {
        return None;
    }
    let mut clean = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            _ => return None,
        }
    }
    Some(clean)
}

fn guess_content_type(path: &str) -> &'static str {
    if path.ends_with(".json") {
        "application/json"
    } else if path.ends_with(".onnx") || path.ends_with(".bin") {
        "application/octet-stream"
    } else if path.ends_with(".txt") {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

fn with_cors_headers(mut resp: Response<Body>) -> Response<Body> {
    let headers = resp.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Type"),
    );
    resp
}

fn text_error_response(status: StatusCode, msg: String) -> Response<Body> {
    let resp = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(msg))
        .unwrap_or_else(|_| Response::new(Body::empty()));
    with_cors_headers(resp)
}

async fn handle_hf_asset(
    method: Method,
    State(state): State<ProxyState>,
    AxumPath(raw_path): AxumPath<String>,
) -> Response<Body> {
    if method == Method::OPTIONS {
        return with_cors_headers(
            Response::builder()
                .status(StatusCode::NO_CONTENT)
                .body(Body::empty())
                .unwrap_or_else(|_| Response::new(Body::empty())),
        );
    }

    if method != Method::GET && method != Method::HEAD {
        return text_error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed".into());
    }

    let Some(rel_path) = sanitize_relative_path(&raw_path) else {
        return text_error_response(
            StatusCode::FORBIDDEN,
            format!("Disallowed Kokoro proxy path: {raw_path}"),
        );
    };

    let disk_path = state.cache_dir.join(&rel_path);
    let content_type = guess_content_type(&raw_path);

    // 1) Serve straight from local disk cache if already downloaded
    if let Ok(meta) = tokio::fs::metadata(&disk_path).await {
        if meta.is_file() && meta.len() > 0 {
            if method == Method::HEAD {
                let resp = Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, content_type)
                    .header(header::CONTENT_LENGTH, meta.len().to_string())
                    .body(Body::empty())
                    .unwrap_or_else(|_| Response::new(Body::empty()));
                return with_cors_headers(resp);
            }
            if let Ok(bytes) = tokio::fs::read(&disk_path).await {
                let resp = Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, content_type)
                    .header(header::CONTENT_LENGTH, bytes.len().to_string())
                    .body(Body::from(bytes))
                    .unwrap_or_else(|_| Response::new(Body::empty()));
                return with_cors_headers(resp);
            }
        }
    }

    // 2) Fetch from HuggingFace natively via reqwest (handles 302 redirects & TLS reliably)
    let upstream_url = format!("https://huggingface.co/{}", raw_path.trim_start_matches('/'));
    let upstream = match state.client.get(&upstream_url).send().await {
        Ok(r) => r,
        Err(e) => {
            return text_error_response(
                StatusCode::BAD_GATEWAY,
                format!("Failed to download Kokoro asset from HuggingFace: {e}"),
            );
        }
    };

    if !upstream.status().is_success() {
        let code = upstream.status();
        return text_error_response(
            StatusCode::from_u16(code.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
            format!("HuggingFace returned HTTP {code} for {raw_path}"),
        );
    }

    let bytes = match upstream.bytes().await {
        Ok(b) => b,
        Err(e) => {
            return text_error_response(
                StatusCode::BAD_GATEWAY,
                format!("Interrupted reading Kokoro asset bytes: {e}"),
            );
        }
    };

    // Atomically persist to disk cache so future launches are 100% offline & instant
    if let Some(parent) = disk_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    let tmp_path = disk_path.with_extension(format!("part.{}", Uuid::new_v4().simple()));
    if tokio::fs::write(&tmp_path, &bytes).await.is_ok() {
        let _ = tokio::fs::rename(&tmp_path, &disk_path).await;
    }

    let len = bytes.len();
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(bytes)
    };

    let resp = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .unwrap_or_else(|_| Response::new(Body::empty()));
    with_cors_headers(resp)
}
