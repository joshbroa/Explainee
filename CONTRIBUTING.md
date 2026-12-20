# Contributing to Explainee

Thank you for your interest in contributing to **Explainee**! Explainee is an open-source, local-first desktop learning studio built in Rust (Tauri v2) and React 19 + TypeScript.

## Development Setup

### Prerequisites
- **Node.js** 20+ and **npm**
- **Rust** toolchain (`rustup` / `cargo` 1.77.2+)
- **Tauri v2 OS prerequisites**:
  - **Windows:** Visual Studio C++ Build Tools + Microsoft Edge WebView2
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libssl-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`

### Quick Start

```bash
npm install
npm run tauri dev
```

To iterate on frontend UI in a standalone browser (using the local preview fallback store):

```bash
npm run dev
```

## Verification Before Opening a Pull Request

Run all checks locally before submitting a PR:

```bash
# TypeScript typecheck + production Vite bundle
npm run build

# Rust compiler warnings check
cargo check --manifest-path src-tauri/Cargo.toml

# Full Rust unit & E2E integration test suite
cargo test --manifest-path src-tauri/Cargo.toml
```

## Design & Architecture Guidelines

1. **Nordic Native Desktop Discipline:**
   - Maintain a strict `h-screen w-screen overflow-hidden` native desktop viewport with zero outer webpage scrolling.
   - Use crisp light-mode surfaces (`#F4F6F9` chrome, `#FFFFFF` panes, `1px` `#E2E8F0` dividers, `#2563EB` Cobalt primary accents).
   - Use `lucide-react` stroke icons exclusively — **no Unicode emojis** in UI chrome.
   - Keep Chess.com pedagogical move ratings strictly border-only on user message bubbles.
2. **Strict Spoiler Protection:**
   - Never expose unexplained mark-scheme criteria, exact answer formulas, or answer keywords in Teaching Goals, Whiteboard defaults, or rating popovers until the learner has independently explained them.
3. **Security & Local-First Privacy:**
   - Never pass user text through shell interpolation (`cmd /c` / `sh -c`); invoke CLI subprocesses directly via `tokio::process::Command` arguments and temp-file handoff.
   - Never store API keys in plaintext SQLite; always use the OS credential store via `keyring`.
   - Bind embedded local servers (MCP & Kokoro asset proxy) strictly to `127.0.0.1`.
4. **Adding New AI Providers or Agents:**
   - Implement the async `LlmProvider` trait in `src-tauri/src/ai/provider.rs`.
   - Register new Student or Teaching Mentor personas in `src-tauri/src/gamification.rs` and add matching portraits in `src/components/agents/AgentPortrait.tsx`.

## License

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in Explainee shall be dual-licensed under **MIT OR Apache-2.0**, without any additional terms or conditions.
