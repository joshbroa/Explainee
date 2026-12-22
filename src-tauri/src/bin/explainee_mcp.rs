//! Dedicated headless console stdio MCP server binary (`explainee-mcp`) for
//! external desktop AI apps (Claude Desktop, Claude Code, Codex, Cursor, Windsurf, VS Code).
//!
//! Opens Explainee's SQLite database directly in WAL mode (so it works seamlessly even
//! when the Explainee desktop GUI is closed) and NEVER invokes Explainee's internal AI provider.

use std::io::{self, BufRead, Write};
use std::path::PathBuf;

use explainee_lib::db::Database;
use explainee_lib::external_mcp::protocol::dispatch_external_mcp_jsonrpc;
use explainee_lib::external_mcp::resolve_default_app_data_dir;

fn parse_data_dir_arg() -> PathBuf {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--data-dir" {
            if let Some(val) = args.next() {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return PathBuf::from(trimmed);
                }
            }
        } else if let Some(val) = arg.strip_prefix("--data-dir=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
    }
    resolve_default_app_data_dir()
}

fn main() {
    let app_data_dir = parse_data_dir_arg();
    let db_path = app_data_dir.join("explainee.db");

    let db = match Database::open(app_data_dir.clone(), db_path.clone()) {
        Ok(db) => db,
        Err(err) => {
            eprintln!(
                "[explainee-mcp] Failed to open Explainee database at '{}': {err}",
                db_path.display()
            );
            std::process::exit(1);
        }
    };

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let payload: serde_json::Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(err) => {
                let parse_err = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": format!("Parse error: {err}") }
                });
                let _ = writeln!(out, "{parse_err}");
                let _ = out.flush();
                continue;
            }
        };

        let result = dispatch_external_mcp_jsonrpc(&db, payload);
        if let Some(resp) = result.response {
            if let Ok(serialized) = serde_json::to_string(&resp) {
                if writeln!(out, "{serialized}").is_err() || out.flush().is_err() {
                    break;
                }
            }
        }
    }
}
