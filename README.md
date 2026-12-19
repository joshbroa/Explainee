# Explainee

> **Work in Progress (Active Milestone Development)** — This temporary README will be expanded into the complete user & contributor guide in Milestone 7.

**Explainee** is an open-source, local-first desktop learning studio built around the **Feynman Technique** — teaching AI student personas under Socratic mentor supervision, with Chess.com-style pedagogical move ratings, full spoiler protection, FSRS spaced repetition, and a crisp **Nordic Native** desktop interface.

---

## Tech Stack

- **Desktop Shell & Backend:** Rust + [Tauri v2](https://v2.tauri.app/)
- **Local Persistence:** SQLite (`rusqlite`, WAL mode, versioned schema migrations in `src-tauri/migrations/`)
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4
- **Icons & Audio:** `lucide-react` stroke icons (zero emojis) + synthesized Web Audio API SFX engine
- **Portability:** `.explainee` ZIP archive format for sharing full courses or individual lessons (preserving topics and context files)

---

## Current Milestone Progress

- [x] **Milestone 1 — Foundation & Nordic Native Shell:** Tauri v2 + React/TS/Tailwind scaffold, SQLite WAL migrations, Web Audio SFX engine, layered 2D SVG avatar, anchored-burger collapsible left nav rail, and `merge-milestone.cmd`.
- [x] **Milestone 2 — Course Library, Context Vault & `.explainee` Portability:** Full Course / optional Topic / Lesson / Concept CRUD, PDF/PPTX/DOCX/Markdown/Image Context Vault ingestion, and `.explainee` ZIP export/import.
- [x] **Milestone 3 — Pluggable AI (CLI-First + Embedded MCP), TTS/STT & Lesson Studio:** Tier 1 Subscription CLI Bridges (Claude Code, Codex, Custom) + localhost Bearer-authenticated Embedded MCP Server with Structured-JSON fallback, Tier 2 BYOK APIs (OS Keyring), Tier 3 Local Hardware Models (Ollama/LM Studio discovery), Voice TTS/STT, and AI + Manual Lesson Studio.
- [x] **Milestone 4 — Interleaved Lesson Engine, Animated Slide Player, Built-In Kokoro-82M TTS & Dual-Agent Teaching Arena:** Lagged `Learn -> Teach` resumable state machine, built-in zero-setup Kokoro-82M neural TTS (`kokoro-js` WebGPU/WASM), animated slide player with clickable sources, Dual-Agent Teaching Arena with Swap Focus, border-only official Chess.com ratings, one-shot marking, strict spoiler redaction, automatic whiteboard attachment, stepped fixed-gem composer timer, and direct text + voice Mentor dialogue.
- [ ] **Milestone 5 — Consolidation (FSRS Spaced Repetition)**
- [ ] **Milestone 6 — Gamification, Chests, Gem Shop & 2D Character Creator**
- [ ] **Milestone 7 — Polish, Open-Source Readiness, Full Documentation & E2E Testing**

---

## Local Development

### Prerequisites
- **Node.js** 20+ & **npm**
- **Rust** toolchain (`rustup` / `cargo`)
- Platform Tauri v2 prerequisites (on Windows: Visual Studio C++ Build Tools + Microsoft Edge WebView2)

### Commands

```bash
# Install frontend dependencies
npm install

# Run frontend in browser preview mode (http://localhost:1420)
npm run dev

# Run the native Tauri v2 desktop application
# (Windows note: if you just installed Rust, open a new PowerShell window first or run:
#  $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH")
npm run tauri dev

# Typecheck & build frontend
npm run build

# Run Rust checks & unit tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## Repository Structure

```text
Explainee/
├── src/                  # React 19 + TypeScript + Tailwind CSS UI
│   ├── audio/            # Synthesized Web Audio API SFX engine
│   ├── components/       # Shell, 2D Vector Avatar, reusable Nordic Native components
│   ├── lib/              # Tauri IPC wrappers & browser preview fallback
│   ├── styles/           # Nordic Native CSS tokens & typography rules
│   ├── theme/            # Design tokens & official 10 Chess.com rating definitions
│   └── views/            # Desktop workspace screens
├── src-tauri/            # Rust Tauri v2 backend
│   ├── migrations/       # Versioned SQLite schema migrations
│   └── src/              # Database layer, context ingestion, .explainee archives, IPC commands
└── merge-milestone.cmd   # Windows milestone release helper (gemini-dev -> main)
```
