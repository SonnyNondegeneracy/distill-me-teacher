<div align="center">

# DistillMe Teacher

### 让你的数字分身当老师

*"我的故乡星球也有这种职业，他们的名字叫。。。教师。"*

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-green.svg)](https://nodejs.org/)
[![DistillMe](https://img.shields.io/badge/DistillMe-v1.2.0-blueviolet)](https://github.com/SonnyNondegeneracy/distill-me)

[快速开始](#快速开始) · [功能特性](#功能特性) · [风格配置](#教师风格配置) · [架构](#架构) · [English](README_EN.md)

</div>

---

## 这是什么

[DistillMe](https://github.com/SonnyNondegeneracy/distill-me) 蒸馏出了一个有记忆、有个性的数字灵魂。[DistillMe VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber) 给了它一副 3D 躯体。**DistillMe Teacher** 给了它**教学能力**——知识库检索、板书系统、教学计划、语音讲课。

上传知识库 → 配置教师风格 → 语音克隆 → 开始教学。

```
教材 / 讲义 / 题库
    ↓ LLM 蒸馏
结构化知识记忆 + FAISS 索引
    ↓ 教师风格 + 语音克隆
能讲课、写板书的 AI 教师
    ↓ 学生个性化追踪
因材施教的一对一辅导
```

![DistillMe Teacher 教学界面](demo.png)

---

## 功能特性

### 教学对话 — 不只是问答

学生提问 → 知识库检索 → LLM 生成 → 板书渲染 → TTS 语音，全链路自动。

- **知识库驱动**：FAISS 向量检索 + 分层知识记忆，回答时自动引用相关教材内容
- **双通道记忆**：知识库（永不衰减）+ 学生档案（错误追踪 / 偏好 / 掌握度）
- 对话历史自动保存，多会话管理

### 板书 — LaTeX 实时编译

对话中 AI 自动写板书（LaTeX → PDF → PNG），内联渲染在聊天中。

- **自动生成**：AI 回复中的 `<blackboard>` 标签自动编译显示
- **语音同步**：TTS 播放时自动翻页板书，讲到哪页翻到哪页
- **手动编辑器**：板书面板支持手动输入 LaTeX 编译预览

### 教学计划 — AI 主动讲课

不只是被动答疑，AI 可以**主动按计划讲授**一整节课。

- **LLM 自动生成**：输入主题，生成分章节的结构化教学计划
- **讲课模式**：点击某章节的「讲课」按钮，AI 主动讲授
- **聊天集成**：对话中自动引用活跃教学计划

### 语音 — 用你自己的声音讲课

DashScope CosyVoice TTS，支持从 10 秒音频克隆声音。

- 语速、音调、音量可调
- TTS 播放与板书翻页自动同步

### 学生个性化 — 因材施教

AI 从对话中自动提取学生信息，保存为记忆：

- `<student-error>` — 错误追踪（严重度分级）
- `<student-preference>` — 学习偏好
- `<student-mastery>` — 知识掌握程度

下次对话自动加载，真正的因材施教。

### 知识库管理

- **Web UI 上传**：拖拽上传教材文件（PDF、TXT、MD、DOCX 等），LLM 蒸馏为结构化知识记忆
- **命令行批量导入**：`node server/import-knowledge.mjs` 批量处理大题典等结构化数据
- **FAISS 向量检索**：自动建索引，对话时按语义检索最相关的知识片段

---

## 快速开始

### 1. 环境要求

| 依赖 | 版本 | 用途 |
|------|------|------|
| [Node.js](https://nodejs.org/) | 18+ | 前后端运行 |
| Python | 3.9+ | FAISS 索引、嵌入模型（DistillMe 依赖） |
| [ffmpeg](https://ffmpeg.org/) | 任意 | 语音克隆音频处理 |
| pdflatex + poppler-utils | 任意 | 板书编译（`pdflatex` + `pdftoppm`） |

**API Keys（在设置标签页或 config.json 填入）：**

| 服务 | 用途 | 获取 |
|------|------|------|
| LLM API | 对话 + 知识蒸馏（Anthropic 兼容接口） | [Anthropic](https://console.anthropic.com/) / [DashScope](https://dashscope.console.aliyun.com/) 等 |
| DashScope API | CosyVoice TTS + 语音克隆 | [阿里云百炼](https://dashscope.console.aliyun.com/) |

### 2. 安装 DistillMe（记忆引擎）

```bash
git clone https://github.com/SonnyNondegeneracy/distill-me.git
cd distill-me
pip install torch>=2.0.0 sentence-transformers>=2.2.0 faiss-cpu>=1.7.4 numpy>=1.24.0
npm install
cd ..
```

### 3. 安装 DistillMe Teacher

```bash
git clone https://github.com/SonnyNondegeneracy/distill-me-teacher.git
cd distill-me-teacher
npm install
```

### 4. 配置

```bash
cp config.example.json config.json
```

编辑 `config.json`，填入：

| 字段 | 说明 |
|------|------|
| `distillMePath` | DistillMe 核心项目路径（步骤 2 克隆的目录） |
| `anthropic.apiKey` | LLM API key |
| `anthropic.baseUrl` | LLM API 地址 |
| `anthropic.model` | 模型名称 |
| `dashscope.apiKey` | DashScope API key（TTS + 声音克隆） |
| `persona.slug` | 教师人格标识 |

### 5. 启动

```bash
npm run dev
# 前端: http://localhost:5174
# 后端: http://localhost:3002

# 安全重启
bash restart.sh
```

### 6. 首次使用

1. 打开 **语音蒸馏** 标签页 → 上传录音克隆声音
2. 上传 `style_profile.json`（见下文）或从 DistillMe VTuber 蒸馏产出中获取
3. 打开 **知识库** 标签页 → 上传教材文件 → 点击「处理」
4. 打开 **教学计划** 标签页 → 输入主题生成计划 → 点击「讲课」
5. 直接在聊天框提问也可以

---

## 教师风格配置

`style_profile.json` 定义 AI 教师的语言风格，注入到 system prompt 中。这是让 AI "说话像你"的关键。

### 格式

```json
{
  "name": "教师名字",
  "tone": "严谨自信、逻辑清晰",
  "formality": 0.7,
  "catchphrases": ["显而易见", "注意这里的物理图像"],
  "explanation_style": "先给出直觉，再做严格推导；善用日常类比",
  "sentence_patterns": ["偏好简洁短句", "用反问引导思考"],
  "humor_style": "偶尔用夸张类比制造幽默",
  "emphasis_patterns": ["用'注意'引出关键点", "重复核心概念"],
  "verbosity": "适中",
  "teaching_approach": "通过提问检验理解，先肯定再纠正"
}
```

### 生成方式

#### 方式一：用 Claude / LLM 从材料生成

准备教师的录音转写、授课讲稿或聊天记录，让 LLM 分析：

> 请分析以下教师的说话/写作材料，提取语言风格特征，按以下 JSON 格式输出：
> `{ "name", "tone", "catchphrases", "explanation_style", "humor_style", ... }`
>
> 材料：[粘贴教师文本]

#### 方式二：结合 DistillMe / DistillMe VTuber 产出

如果已用 [DistillMe VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber) 蒸馏过人格，产出的 `teacher_profile.json` 中包含 `communication` 和 `teaching_style` 字段，可直接整理为 `style_profile.json`。本系统也会自动 fallback 读取 `teacher_profile.json`。

[DistillMe](https://github.com/SonnyNondegeneracy/distill-me) 核心的人格蒸馏流程同样会产出风格相关的数据，可作为参考。

#### 方式三：手动编写

根据你想要的教师风格直接编写 JSON。

#### 方式四：Web UI 上传

在「语音蒸馏」面板中点击「上传 style_profile.json」按钮。

### 存放位置

```
~/.claude/distill_me/<slug>/style_profile.json
```

`<slug>` 对应 config.json 中 `persona.slug` 的值。

---

## 架构

### 教学管线

```
学生输入 / 讲课指令
    ↓
1. FAISS 向量检索 → 知识库记忆 + 学生档案
    ↓
2. System Prompt（教学角色 + 语言风格 + 知识注入 + 学生档案）
    ↓
3. LLM 流式生成（Anthropic 兼容 API）
    ↓
4. 解析板书标签 → LaTeX → pdflatex → pdftoppm → PNG
    ↓
5. CosyVoice TTS → 语音合成 → 板书翻页同步
    ↓
6. 自动提取学生错误 / 偏好 / 掌握度 → 保存记忆
```

### 项目结构

```
server/
├── index.mjs              Express + WebSocket 入口
├── ws.mjs                 WebSocket 对话（教学 prompt + 风格注入 + 双通道记忆）
├── tts.mjs                CosyVoice TTS + 语音克隆
├── distill.mjs            声音克隆 + 知识上传处理 + 风格管理
├── blackboard.mjs         LaTeX 板书编译
├── plans.mjs              教学计划 CRUD + LLM 生成
├── config.mjs             配置读写
├── api.mjs                REST API 路由
└── import-knowledge.mjs   知识数据批量导入

src/
├── components/
│   ├── ControlPanel.jsx       主布局 + Tab 导航 + TTS-板书同步
│   ├── ChatPanel.jsx          聊天界面（含板书内联渲染）
│   ├── DistillPanel.jsx       声音克隆 + 风格上传
│   ├── KnowledgePanel.jsx     知识库管理
│   ├── TeachingPlanPanel.jsx  教学计划
│   ├── BlackboardPanel.jsx    板书编辑器
│   ├── VoiceControls.jsx      语音参数
│   ├── Settings.jsx           系统设置
│   └── ConversationSidebar.jsx
└── hooks/
    ├── useChat.js             WebSocket + 板书事件
    └── useTTS.js              TTS 播放 + 板书翻页同步
```

---

## 与 DistillMe 生态的关系

```
DistillMe（灵魂）              DistillMe Teacher（教学）
├─ 人格蒸馏                    ├─ 知识库 FAISS 检索
├─ 记忆图谱                    ├─ LaTeX 板书系统
├─ FAISS 向量检索    ────→     ├─ 教学计划 + 讲课模式
├─ MLP 在线学习                ├─ 学生个性化追踪
└─ 身份系统                    └─ TTS 语音 + 声音克隆

DistillMe VTuber（直播）
├─ VRM 3D 形象
├─ 表情混合 + 口型同步
├─ 直播弹幕接入
└─ OBS 叠加层
```

三个项目共享同一套记忆系统和人格数据。[DistillMe](https://github.com/SonnyNondegeneracy/distill-me) 是记忆引擎，[VTuber](https://github.com/SonnyNondegeneracy/DistillMe-VTuber) 给灵魂加上直播躯体，**Teacher** 给灵魂加上教学能力。

---

## License

MIT · 数据纯本地，不上传任何东西

</div>
