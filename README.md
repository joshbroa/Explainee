# Explainee

**Explainee** is an open-source, local-first desktop learning studio built around the **Feynman Technique** — learn concepts through animated narrated slides, then master them by teaching AI student personas on an interactive whiteboard under Socratic mentor supervision, backed by **Chess.com-style move ratings**, **strict spoiler protection**, and **FSRS v5 spaced repetition**.

Built with **Rust (Tauri v2)**, **SQLite (WAL)**, **React 19**, **TypeScript**, and **Tailwind CSS v4**.

---

## Key Features

### 1. Lagged Interleaved Learning & Teaching Engine
- **1-Concept Delayed Active Recall:** For lessons with $N \ge 2$ concepts, Explainee automatically interleaves learning and teaching with a 1-concept lag:
  $$\text{Learn}(C_1) \rightarrow \text{Learn}(C_2) \rightarrow \text{Teach}(C_1) \rightarrow \text{Learn}(C_3) \rightarrow \text{Teach}(C_2) \dots \rightarrow \text{Teach}(C_N)$$
- **Animated Slide Player:** Step-reveal slides with auto-playing built-in **Kokoro-82M Neural TTS** narration, live synced captions, playback speed (`0.75x`–`2.0x`), and clickable **Sources & References** linking directly to uploaded course PDFs/slides or external URLs.

### 2. Dual-Agent Teaching Arena (Student + Whiteboard + Mentor)
- **Strict Role Separation:** Your **Student Agent** (e.g. *Alex*, *Quacksworth*, *Barnaby*, *Mittens*, *Bit-0*, *Archibald*) acts strictly as a curious classmate learning from you — never grading or lecturing — while your **Teaching Mentor** (e.g. *Coach Vera*, *GM Magnus-Bot*, *Socrates Jr.*, *Dr. Spark*, *Chief Examiner Sterling*) grades your explanation and provides direct text + voice Socratic coaching.
- **Official 10 Chess.com Pedagogical Move Ratings:** Every explanation receives a calibrated, non-pedantic rating (`Brilliant !!`, `Great !`, `Best ★`, `Excellent`, `Good`, `Book`, `Inaccuracy ?!`, `Mistake ?`, `Miss ×`, `Blunder ??`) displayed via crisp **border-only** bubble colouring, one-shot first-attempt marking, and a conciseness rubric (`Brilliant` requires full marks + conciseness; incomplete answers are never inflated).
- **Full Spoiler Protection:** Unexplained mark-scheme criteria stay blurred and obscured across the UI, Teaching Goal, Whiteboard, and Rating Inspector until you explain them independently.
- **Interactive Pan & Zoom Whiteboard with Automatic Vision Attachment:** Freehand pen, highlighter, shapes, eraser, undo/redo, pan (`Space + Drag`), and zoom (`50%`–`250%`). Any edits are automatically snapshotted as PNG and attached to your reply (zero manual attach buttons) — and clicking any sent whiteboard thumbnail in chat reloads its editable strokes straight back onto the canvas.
- **Stepped Fixed-Gem Turn Timer:** Locks full gem stakes per stage (`+30` → `+15` → `+5` → `∞ 0 gems`), pauses automatically while AI agents are generating, scales integer gems strictly by marks earned (`0` marks = `0` gems), persists across navigation so it cannot be reset, and animates earned gems straight to your top-right balance.

### 3. FSRS v5 Spaced-Repetition Consolidation Hub
- Powered by the official [`fsrs`](https://crates.io/crates/fsrs) Rust crate tracking memory stability, difficulty, and retrievability across every taught concept.
- Launch focused **5-Min Recall Sprints** or single-concept practice directly inside the same full-width Dual-Agent Teaching Arena (Student + Whiteboard + Mentor).

### 4. Course Context Vault & `.explainee` Portable Archives
- Organize study material by **Course → optional Topic → Lesson → Concept**.
- Upload PDFs, PowerPoint slides (`.pptx`), Word docs (`.docx`), Markdown, plain text, and images/screenshots to both Course-level and Lesson-level Context Vaults.
- Build lessons with the **Autonomous Lesson Builder Agent** (using your uploaded notes and past exam papers) or craft them in the **Manual Editor**.
- Export and import complete courses or individual lessons (preserving topics and context media) as single portable `.explainee` ZIP archives.

### 5. Gamification, Streaks, Chests, Gem Shop & 2D Character Studio
- **Daily Streaks & Auto-Freezes:** Complete 1 Lesson or 1 Consolidation Sprint per local calendar day to grow your streak and unlock a **Daily Chest**; up to 2 **Streak Freezes** automatically protect missed days.
- **Weighted Chest Vault & Continuous Levelling:** Progressive XP curve ($\lfloor 100 \times \text{Level}^{1.35} \rfloor$) with **Level Milestone Chests** every 5 levels, weighted rarity drops (Common 55%, Rare 33%, Epic 9%, Legendary 3%), and **Activate Now** vs **Save to Inventory** for XP & Gem Boosts.
- **Gem Shop & 11 Unlockable Agents:** Unlock and equip 6 Student personas and 5 Teaching Mentor personas, each with distinct system prompts and custom portraits.
- **2D Vector Character Studio:** Modular 9-layer vector avatar creator with 75+ options, 13 bespoke sculpted hairstyles, precision-fitted hats that automatically tuck tall hair underneath, live try-on previews in both Studio and Shop, and real 10-rating + 10-week streak telemetry.

---

## AI Provider Setup (3 Pluggable Tiers)

Configure providers inside **Settings (`Ctrl + ,`) → AI Providers**:

### Tier 1 — Subscription CLI Bridges *(Recommended)*
Use your existing authenticated developer CLI subscriptions with zero per-token API billing. Explainee invokes CLIs directly via `tokio::process::Command` (never shell-interpolated) using temp-file handoff for large context and whiteboard PNG snapshots:
- **Claude Code CLI:** Install and sign in via `claude` (`claude -p --output-format json --json-schema ...`).
- **OpenAI Codex CLI:** Install and sign in via `codex` (`codex exec --json --output-schema ...`).
- **Custom CLI Bridge:** Configure any custom executable path and argument template without recompiling.
- **Embedded Explainee MCP Server:** Optional localhost-only (`127.0.0.1`) Bearer-authenticated MCP server exposing 6 scoped course/lesson tools for autonomous workflows, with an automatic **Structured-JSON fallback** if headless MCP is unavailable.

### Tier 2 — BYOK APIs
Native HTTPS adapters for **OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**, and any **Custom OpenAI-Compatible** endpoint. API keys are stored exclusively in your operating system's native credential store (`keyring`) and never written to SQLite.

### Tier 3 — Local Hardware Models (100% Offline)
Connect to local OpenAI-compatible servers with automatic `/v1/models` discovery:
- **Ollama** (`http://localhost:11434/v1`)
- **LM Studio** (`http://localhost:1234/v1`)
- **`llama.cpp` server** or any custom local endpoint

> **Zero-Setup Demo Mode:** Explainee ships with a built-in **Offline Demo Provider** so every workflow, lesson engine step, FSRS recall sprint, and test runs out of the box with no external keys or CLIs required.

---

## Built-In Neural Voice Narration (TTS) & Voice Chat (STT)

- **Built-In Kokoro-82M Neural TTS (Default):** Runs smoothly inside a dedicated ES Module Web Worker (`kokoro-js` on WebGPU/WASM) with local Rust disk-cached model weights and sentence-level streaming — zero UI freezes and zero manual server setup.
- **Per-Agent Voice Picker:** Assign distinct voices for the **Slide Narrator**, **Student Agent**, **Teaching Mentor**, and **Marking Review** in **Settings → Voice & Audio**, with instant Play/Stop toggles on every message.
- **Mentor Voice Chat (STT):** Speak directly to your Teaching Mentor using Web Speech Recognition (zero-setup default) or a local Whisper-compatible transcription endpoint.

---

## Keyboard Shortcuts

Press **`?`** (or **`Ctrl + /`**) anywhere in the app to open the interactive shortcuts reference:

| Shortcut | Action |
| --- | --- |
| `Ctrl / Cmd + B` | Expand or collapse the left navigation rail |
| `Alt + 1` – `Alt + 5` | Switch between Home, Courses, Consolidation, Shop, and Profile |
| `Ctrl / Cmd + ,` | Open Settings & AI Provider Hub |
| `Alt + W` | Expand / swap Whiteboard and Student Chat focus |
| `Space + Drag` | Pan across the Whiteboard canvas |
| `Enter` / `Shift + Enter` | Send message / insert newline in chat composers |
| `?` / `Esc` | Open Keyboard Shortcuts / close active modal |

---

## Local Development & Building

### Prerequisites
- **Node.js** 20+ & **npm**
- **Rust** toolchain (`rustup` / `cargo` 1.77.2+)
- **Tauri v2 platform dependencies:**
  - **Windows:** Visual Studio C++ Build Tools + Microsoft Edge WebView2
  - **macOS:** Xcode Command Line Tools
  - **Linux:** WebKitGTK 4.1 (`libwebkit2gtk-4.1-dev`), OpenSSL, GTK3, `librsvg2-dev`

### Run & Test

```bash
# 1. Install frontend dependencies
npm install

# 2. Launch the native Tauri v2 desktop app (hot-reload)
npm run tauri dev

# (Optional) Launch browser-only UI preview at http://localhost:1420
npm run dev

# 3. Run frontend TypeScript check + production Vite build
npm run build

# 4. Run Rust compiler check + full unit & E2E integration test suite
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml

# 5. Build native desktop installer bundle
npm run tauri build
```

---

## Architecture Overview

```text
Explainee/
├── src/                        # React 19 + TypeScript + Tailwind CSS v4 frontend
│   ├── audio/                  # Web Audio SFX engine, Kokoro-82M Web Worker & TTS/STT manager
│   ├── components/
│   │   ├── agents/             # High-craft portraits for all 11 Student & Mentor agents
│   │   ├── avatar/             # 9-layer modular 2D vector Character Creator renderer
│   │   ├── gamification/       # Animated Chest Vault, Streak Freezes & Milestone Track
│   │   ├── shell/              # Anchored-burger NavRail, TopHeader & KeyboardShortcutsModal
│   │   └── teaching/           # StudentChatPane, WhiteboardPane, TeachingMentorPane & Slide Player
│   ├── lib/                    # Typed Tauri IPC wrappers + standalone browser fallback
│   ├── styles/                 # Nordic Native CSS tokens, focus rings & reduced-motion rules
│   ├── theme/                  # Locked Nordic Native palette & 10 Chess.com rating specs
│   └── views/                  # Home, Courses, Lesson Studio, Lesson Runner, Consolidation, Shop, Profile, Settings
├── src-tauri/                  # Rust Tauri v2 backend
│   ├── migrations/             # Versioned SQLite WAL schema migrations (001..005)
│   └── src/
│       ├── ai/                 # 3-tier LlmProvider trait, CLI bridges, Embedded MCP server, Lesson Builder & Kokoro proxy
│       ├── archive.rs          # .explainee ZIP course & lesson exporter/importer
│       ├── consolidation.rs    # FSRS v5 spaced-repetition scheduler & dual-agent recall arena
│       ├── db.rs               # SQLite persistence layer
│       ├── e2e_tests.rs        # End-to-end full-lifecycle integration test suite
│       ├── gamification.rs     # Streaks, auto-freezes, weighted chests, boosts, shop & telemetry
│       ├── ingestion.rs        # Pure-Rust PDF/PPTX/DOCX/Markdown/Image context extraction
│       ├── lesson_engine.rs    # Interleaved Learn -> Teach engine, one-shot marking & spoiler redaction
│       └── voice.rs            # TTS/STT backend bridges & audio cache
├── CONTRIBUTING.md             # Contributor & design guidelines
├── LICENSE-MIT                 # MIT License
└── LICENSE-APACHE              # Apache License 2.0
```

---

## License

Explainee is dual-licensed under either of:

- **MIT License** ([LICENSE-MIT](LICENSE-MIT))
- **Apache License, Version 2.0** ([LICENSE-APACHE](LICENSE-APACHE))

at your option.
