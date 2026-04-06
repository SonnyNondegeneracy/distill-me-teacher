# DistillMe Teacher

教学分身系统 — 将 DistillMe 生态移植到教学场景。

基于 [DistillMe](../distill-me) 的记忆系统和蒸馏管线，为教学场景定制：
- **平面化性格蒸馏**：只保留教学相关的个性特征
- **双通道记忆系统**：知识库（永不过期）+ 学生交互记忆
- **板书生成**：LaTeX 编译为图片，支持公式推导展示
- **语音克隆与播放**：用教师本人声音朗读
- **无数字人形象**：专注于知识传递

## 架构

```
前端参考 distill-me-vtuber，去掉 VRM/3D 组件，增加教学专用 UI。
后端通过 distillMePath 引用 distill-me 核心工具。
技能可迁移 — /distill-me create 创建的人格可直接适配为教师模式。
```

## 功能特性

### 双通道记忆
- **Channel A**: 教师人格材料 → 标准记忆衰减
- **Channel B**: 知识库 → `decay: false`，永不过期，更高重要性
- **Channel C**: 学生错误记忆 → 自动从对话中提取，追踪学生薄弱环节

### 两种蒸馏方式
- **从已有人格创建**（Method A）：选择已有的 distill-me 人格，平面化提取教学特质
- **全新蒸馏**（Method B）：从头蒸馏，使用教学专用提示词

### 板书系统
- LaTeX → PDF → PNG（本地 pdflatex + ImageMagick）
- 对话中自动检测 `<blackboard>` 标签并编译
- 手动编辑器 + 历史记录

### 语音
- DashScope CosyVoice TTS
- 声音克隆（上传音频 / 录音）
- 语速、音调、音量调节

## 依赖

- Node.js 18+
- Python 3.9+（用于 FAISS 索引和嵌入）
- [distill-me](../distill-me) 核心项目
- pdflatex（`brew install --cask mactex` 或 `apt install texlive`）
- poppler-utils（pdftoppm，`brew install poppler` 或 `apt install poppler-utils`）
- ffmpeg（声音克隆需要）

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 配置
cp config.example.json config.json
# 编辑 config.json，设置 distillMePath、API key 等

# 3. 启动
npm run dev
# 前端: http://localhost:5174
# 后端: http://localhost:3002
```

## 配置说明

```json
{
  "distillMePath": "/path/to/distill-me",   // distill-me 项目路径
  "anthropic": {
    "apiKey": "sk-...",                      // LLM API key
    "baseUrl": "https://api.anthropic.com",
    "model": "claude-sonnet-4-20250514"
  },
  "dashscope": {
    "apiKey": "sk-...",                      // TTS API key
    "ttsModel": "cosyvoice-v3-flash",
    "voiceId": "longanyang"
  },
  "persona": {
    "slug": "YourTeacher",                   // 教师人格 slug
    "userId": "student"                      // 默认学生 ID
  },
  "knowledge": {
    "defaultImportance": 0.85,               // 知识记忆默认重要性
    "chunkSize": 8000,                       // 知识文本切片大小
    "topK": 12                               // 知识检索 top-k
  }
}
```

## 使用流程

### 1. 创建教学分身

**方式 A：从已有人格**
1. 先用 `/distill-me create "张教授"` 创建基础人格
2. 在蒸馏面板选择"从已有人格创建"
3. 选择人格 → 自动平面化为教学档案

**方式 B：全新蒸馏**
1. 在蒸馏面板选择"全新蒸馏"
2. 上传教师材料（讲义、教学记录、个人简介等）
3. 输入名称 → 蒸馏

### 2. 上传知识库

在"知识库"面板上传教学内容：
- 教材章节、讲义、笔记、论文
- 可标注科目和章节信息
- 知识记忆永不过期，优先检索

### 3. 开始教学

在聊天面板向教学分身提问。系统会：
- 自动检索相关知识记忆
- 用教师风格回答
- 需要时生成 LaTeX 板书
- 追踪学生错误

## 技术架构

```
distill-me-teacher/
├── server/
│   ├── index.mjs          # Express + WS 服务
│   ├── api.mjs            # REST API 路由
│   ├── ws.mjs             # WebSocket 聊天（教学 system prompt）
│   ├── tts.mjs            # TTS 语音合成 + 克隆
│   ├── distill.mjs        # 教学蒸馏（双通道）
│   ├── blackboard.mjs     # LaTeX 板书编译
│   └── config.mjs         # 配置持久化
├── src/
│   ├── components/
│   │   ├── ControlPanel    # 主布局（无 3D 模型）
│   │   ├── ChatPanel       # 聊天面板（含板书内联渲染）
│   │   ├── VoiceControls   # 语音控制
│   │   ├── DistillPanel    # 蒸馏面板（双模式）
│   │   ├── KnowledgePanel  # 知识库管理
│   │   ├── BlackboardPanel # 板书编辑器 + 历史
│   │   ├── Settings        # 设置
│   │   └── ConversationSidebar # 对话历史
│   └── hooks/
│       ├── useChat.js      # WebSocket 状态
│       └── useTTS.js       # TTS 播放
```

## 与 distill-me-vtuber 的区别

| | VTuber | Teacher |
|---|---|---|
| **目标** | 完整人格复刻 + 3D 形象 | 教学知识传递 |
| **性格** | 完整大五人格 + 情感模式 | 平面化，仅教学相关特质 |
| **记忆** | 标准记忆衰减 | 知识记忆永不过期 |
| **新功能** | 直播弹幕管线 | LaTeX 板书 + 学生错误追踪 |
| **前端** | 3D VRM 模型 + 唇形同步 | 纯文本 + 板书图片 |
| **通道** | 单通道上传 | 人格 + 知识库双通道 |

## License

MIT
