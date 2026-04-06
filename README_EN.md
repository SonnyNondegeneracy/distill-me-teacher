<div align="center">

# DistillMe Teacher

### Give Your Digital Twin Teaching Powers

*"My home planet has this profession too, their name is... Teacher."*

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-green.svg)](https://nodejs.org/)
[![DistillMe](https://img.shields.io/badge/DistillMe-v1.2.0-blueviolet)](https://github.com/SonnyNondegeneracy/distill-me)

[Quick Start](#quick-start) · [Features](#features) · [Style Config](#teacher-style-profile) · [Architecture](#architecture) · [中文](README.md)

</div>

---

## What Is This

[DistillMe](https://github.com/SonnyNondegeneracy/distill-me) distills a digital soul with memory and personality. [DistillMe VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber) gives it a 3D body for livestreaming. **DistillMe Teacher** gives it **teaching powers** — knowledge retrieval, a blackboard system, lesson plans, and voice lectures.

Upload knowledge → configure teaching style → clone voice → start teaching.

```
Textbooks / Notes / Problem Sets
    ↓ LLM distillation
Structured knowledge memories + FAISS index
    ↓ Teacher style + Voice clone
An AI teacher that lectures and writes on a blackboard
    ↓ Student personalization
Adaptive one-on-one tutoring
```

![DistillMe Teacher Interface](demo.png)

---

## Features

### Teaching Dialogue — More Than Q&A

Student asks → knowledge retrieval → LLM generation → blackboard rendering → TTS speech, fully automated end-to-end.

- **Knowledge-driven**: FAISS vector search + layered knowledge memories — automatically cites relevant textbook content
- **Dual-channel memory**: Knowledge base (never decays) + Student profile (error tracking / preferences / mastery)
- Chat history auto-saved with multi-conversation management

### Blackboard — Real-Time LaTeX

AI automatically writes on the blackboard during conversation (LaTeX → PDF → PNG), rendered inline in chat.

- **Auto-generated**: `<blackboard>` tags in AI responses are compiled and displayed automatically
- **Speech-synced**: Blackboard pages flip in time with TTS playback
- **Manual editor**: Blackboard panel supports manual LaTeX input and preview

### Lesson Plans — AI Teaches Proactively

Not just passive Q&A — AI can **proactively teach an entire lesson** following a structured plan.

- **LLM-generated**: Enter a topic, get a structured multi-section teaching plan
- **Lecture mode**: Click "Lecture" on any section — AI teaches it step by step
- **Chat integration**: Active lesson plan is automatically referenced during conversation

### Voice — Teach in Your Own Voice

DashScope CosyVoice TTS with voice cloning from a 10-second audio sample.

- Adjustable speech rate, pitch, and volume
- TTS playback automatically synced with blackboard page flips

### Student Personalization — Adaptive Teaching

AI automatically extracts student information from conversations and saves it as memory:

- `<student-error>` — Error tracking (severity graded)
- `<student-preference>` — Learning preferences
- `<student-mastery>` — Knowledge mastery levels

Loaded automatically in future conversations for truly adaptive teaching.

### Knowledge Base Management

- **Web UI upload**: Drag and drop textbook files (PDF, TXT, MD, DOCX, etc.), LLM distills them into structured knowledge memories
- **CLI batch import**: `node server/import-knowledge.mjs` for bulk processing structured datasets
- **FAISS vector search**: Auto-builds index, semantically retrieves the most relevant knowledge during conversation

---

## Quick Start

### 1. Requirements

| Dependency | Version | Purpose |
|------------|---------|---------|
| [Node.js](https://nodejs.org/) | 18+ | Frontend + backend |
| Python | 3.9+ | FAISS indexing, embeddings (DistillMe dependency) |
| [ffmpeg](https://ffmpeg.org/) | any | Audio processing for voice cloning |
| pdflatex + poppler-utils | any | Blackboard compilation (`pdflatex` + `pdftoppm`) |

**API Keys (enter in Settings tab or config.json):**

| Service | Purpose | Get it |
|---------|---------|--------|
| LLM API | Dialogue + knowledge distillation (Anthropic-compatible) | [Anthropic](https://console.anthropic.com/) / [DashScope](https://dashscope.console.aliyun.com/) etc. |
| DashScope API | CosyVoice TTS + voice cloning | [Alibaba Cloud](https://dashscope.console.aliyun.com/) |

### 2. Install DistillMe (Memory Engine)

```bash
git clone https://github.com/SonnyNondegeneracy/distill-me.git
cd distill-me
pip install torch>=2.0.0 sentence-transformers>=2.2.0 faiss-cpu>=1.7.4 numpy>=1.24.0
npm install
cd ..
```

### 3. Install DistillMe Teacher

```bash
git clone https://github.com/SonnyNondegeneracy/distill-me-teacher.git
cd distill-me-teacher
npm install
```

### 4. Configure

```bash
cp config.example.json config.json
```

Edit `config.json`:

| Field | Description |
|-------|-------------|
| `distillMePath` | Path to DistillMe core (cloned in step 2) |
| `anthropic.apiKey` | LLM API key |
| `anthropic.baseUrl` | LLM API base URL |
| `anthropic.model` | Model name |
| `dashscope.apiKey` | DashScope API key (TTS + voice cloning) |
| `persona.slug` | Teacher persona identifier |

### 5. Start

```bash
npm run dev
# Frontend: http://localhost:5174
# Backend:  http://localhost:3002

# Safe restart
bash restart.sh
```

### 6. First Use

1. Open **Voice & Distill** tab → upload audio to clone voice
2. Upload `style_profile.json` (see below) or reuse output from DistillMe VTuber
3. Open **Knowledge** tab → upload textbook files → click "Process"
4. Open **Teaching Plans** tab → enter a topic → click "Lecture"
5. Or just ask questions directly in the chat

---

## Teacher Style Profile

`style_profile.json` defines the AI teacher's speaking style and is injected into the system prompt. This is what makes the AI "talk like you."

### Format

```json
{
  "name": "Teacher Name",
  "tone": "Rigorous and confident, logically clear",
  "formality": 0.7,
  "catchphrases": ["Obviously", "Note the physical picture here"],
  "explanation_style": "Start with intuition, then rigorous derivation; use everyday analogies",
  "sentence_patterns": ["Prefers concise sentences", "Uses rhetorical questions"],
  "humor_style": "Occasional exaggerated analogies for humor",
  "emphasis_patterns": ["Introduces key points with 'Note that'", "Repeats core concepts"],
  "verbosity": "moderate",
  "teaching_approach": "Tests understanding through questions, affirms before correcting"
}
```

### How to Generate

#### Option 1: Use Claude / any LLM to analyze materials

Prepare transcripts, lecture notes, or chat logs from the teacher, then prompt an LLM:

> Analyze the following teacher's speaking/writing materials and extract their language style as JSON:
> `{ "name", "tone", "catchphrases", "explanation_style", "humor_style", ... }`
>
> Materials: [paste teacher text]

#### Option 2: From DistillMe / DistillMe VTuber output

If you've already distilled a persona with [DistillMe VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber), the generated `teacher_profile.json` contains `communication` and `teaching_style` fields that can be reorganized into a `style_profile.json`. This system also automatically falls back to reading `teacher_profile.json`.

The [DistillMe](https://github.com/SonnyNondegeneracy/distill-me) core persona distillation pipeline also produces style-related data that can serve as reference.

#### Option 3: Write manually

Craft the JSON file based on your desired teaching persona.

#### Option 4: Upload via Web UI

Use the "Upload style_profile.json" button in the Voice & Distill panel.

### File Location

```
~/.claude/distill_me/<slug>/style_profile.json
```

`<slug>` corresponds to `persona.slug` in config.json.

---

## Architecture

### Teaching Pipeline

```
Student input / Lecture command
    ↓
1. FAISS vector search → Knowledge memories + Student profile
    ↓
2. System Prompt (teaching role + speaking style + knowledge + student profile)
    ↓
3. LLM streaming generation (Anthropic-compatible API)
    ↓
4. Parse blackboard tags → LaTeX → pdflatex → pdftoppm → PNG
    ↓
5. CosyVoice TTS → speech synthesis → blackboard page sync
    ↓
6. Auto-extract student errors / preferences / mastery → save to memory
```

### Project Structure

```
server/
├── index.mjs              Express + WebSocket entry point
├── ws.mjs                 WebSocket chat (teaching prompt + style injection + dual-channel memory)
├── tts.mjs                CosyVoice TTS + voice cloning
├── distill.mjs            Voice cloning + knowledge upload/processing + style management
├── blackboard.mjs         LaTeX blackboard compilation
├── plans.mjs              Teaching plan CRUD + LLM generation
├── config.mjs             Configuration persistence
├── api.mjs                REST API routes
└── import-knowledge.mjs   Batch knowledge import script

src/
├── components/
│   ├── ControlPanel.jsx       Main layout + tabs + TTS-blackboard sync
│   ├── ChatPanel.jsx          Chat interface with inline blackboard rendering
│   ├── DistillPanel.jsx       Voice cloning + style upload
│   ├── KnowledgePanel.jsx     Knowledge base management
│   ├── TeachingPlanPanel.jsx  Teaching plan management
│   ├── BlackboardPanel.jsx    Blackboard editor
│   ├── VoiceControls.jsx      Voice parameter controls
│   ├── Settings.jsx           System settings
│   └── ConversationSidebar.jsx
└── hooks/
    ├── useChat.js             WebSocket + blackboard events
    └── useTTS.js              TTS playback + blackboard page sync
```

---

## Relationship to the DistillMe Ecosystem

```
DistillMe (Soul)                DistillMe Teacher (Teaching)
├─ Persona distillation         ├─ Knowledge base FAISS retrieval
├─ Memory graph                 ├─ LaTeX blackboard system
├─ FAISS vector search  ────→   ├─ Lesson plans + lecture mode
├─ MLP online learning          ├─ Student personalization
└─ Identity system              └─ TTS voice + voice cloning

DistillMe VTuber (Livestream)
├─ VRM 3D avatar
├─ Expression blending + lip sync
├─ Livestream chat integration
└─ OBS overlay
```

All three projects share the same memory system and persona data. [DistillMe](https://github.com/SonnyNondegeneracy/distill-me) is the memory engine, [VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber) adds a livestreaming body, and **Teacher** adds teaching capabilities.

---

## License

MIT · All data stays local, nothing is uploaded

</div>
