import React, { useState, useEffect, useRef, useCallback } from 'react';
import ChatPanel from './ChatPanel.jsx';
import ConversationSidebar from './ConversationSidebar.jsx';
import VoiceControls from './VoiceControls.jsx';
import Settings from './Settings.jsx';
import DistillPanel from './DistillPanel.jsx';
import KnowledgePanel from './KnowledgePanel.jsx';
import BlackboardPanel from './BlackboardPanel.jsx';
import TeachingPlanPanel from './TeachingPlanPanel.jsx';
import useTTS from '../hooks/useTTS.js';
import useChat from '../hooks/useChat.js';

/** Convert LaTeX formula to spoken Chinese text */
function latexToSpoken(latex) {
  let s = latex.trim();
  // Common replacements
  s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1分之$2');
  s = s.replace(/\\sqrt\{([^}]+)\}/g, '根号$1');
  s = s.replace(/\\vec\{([^}]+)\}/g, '$1向量');
  s = s.replace(/\\dot\{([^}]+)\}/g, '$1点');
  s = s.replace(/\\ddot\{([^}]+)\}/g, '$1两点');
  s = s.replace(/\\hat\{([^}]+)\}/g, '$1帽');
  s = s.replace(/\\bar\{([^}]+)\}/g, '$1杠');
  s = s.replace(/\\overline\{([^}]+)\}/g, '$1上划线');
  s = s.replace(/\\partial/g, '偏');
  s = s.replace(/\\nabla/g, '纳布拉');
  s = s.replace(/\\infty/g, '无穷');
  s = s.replace(/\\pi/g, 'π');
  s = s.replace(/\\alpha/g, 'α');
  s = s.replace(/\\beta/g, 'β');
  s = s.replace(/\\gamma/g, 'γ');
  s = s.replace(/\\delta/g, 'δ');
  s = s.replace(/\\epsilon/g, 'ε');
  s = s.replace(/\\theta/g, 'θ');
  s = s.replace(/\\lambda/g, 'λ');
  s = s.replace(/\\mu/g, 'μ');
  s = s.replace(/\\omega/g, 'ω');
  s = s.replace(/\\sigma/g, 'σ');
  s = s.replace(/\\tau/g, 'τ');
  s = s.replace(/\\phi/g, 'φ');
  s = s.replace(/\\rho/g, 'ρ');
  s = s.replace(/\\Delta/g, 'Δ');
  s = s.replace(/\\Omega/g, 'Ω');
  s = s.replace(/\\Sigma/g, 'Σ');
  s = s.replace(/\\int(?:_\{([^}]*)\}\^\{([^}]*)\})?/g, (_, lo, hi) =>
    lo && hi ? `从${lo}到${hi}积分` : '积分');
  s = s.replace(/\\sum(?:_\{([^}]*)\}\^\{([^}]*)\})?/g, (_, lo, hi) =>
    lo && hi ? `从${lo}到${hi}求和` : '求和');
  s = s.replace(/\\lim(?:_\{([^}]*)\})?/g, (_, sub) =>
    sub ? `当${sub}时的极限` : '极限');
  s = s.replace(/\\times/g, '乘');
  s = s.replace(/\\cdot/g, '点乘');
  s = s.replace(/\\div/g, '除以');
  s = s.replace(/\\pm/g, '加减');
  s = s.replace(/\\mp/g, '减加');
  s = s.replace(/\\leq?/g, '小于等于');
  s = s.replace(/\\geq?/g, '大于等于');
  s = s.replace(/\\neq/g, '不等于');
  s = s.replace(/\\approx/g, '约等于');
  s = s.replace(/\\equiv/g, '恒等于');
  s = s.replace(/\\propto/g, '正比于');
  s = s.replace(/\\rightarrow/g, '趋向于');
  s = s.replace(/\\Rightarrow/g, '推出');
  s = s.replace(/\\left|\\right/g, '');
  s = s.replace(/\^2/g, '的平方');
  s = s.replace(/\^3/g, '的立方');
  s = s.replace(/\^\{([^}]+)\}/g, '的$1次方');
  s = s.replace(/_\{([^}]+)\}/g, '下标$1');
  // Strip remaining LaTeX commands
  s = s.replace(/\\[a-zA-Z]+/g, '');
  s = s.replace(/[{}\\]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || '';
}

/** Clean text segment for TTS: strip tags, markdown, convert formulas */
function cleanTextForTTS(text) {
  if (!text) return '';
  return text
    .replace(/<blackboard[\s\S]*?<\/blackboard>/gi, '')
    .replace(/<blackboard[^>]*\/>/gi, '')
    .replace(/<blackboard-image[\s\S]*?<\/blackboard-image>/gi, '')
    .replace(/<blackboard-image[^>]*\/>/gi, '')
    .replace(/<student-error[\s\S]*?<\/student-error>/gi, '')
    .replace(/<student-preference[\s\S]*?<\/student-preference>/gi, '')
    .replace(/<student-mastery[\s\S]*?<\/student-mastery>/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^---+$/gm, '')
    .replace(/\|/g, '')
    .replace(/^[-:]+$/gm, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\$\$([^$]+)\$\$/g, (_, m) => latexToSpoken(m))
    .replace(/\$([^$]+)\$/g, (_, m) => latexToSpoken(m))
    .replace(/\\\((.+?)\\\)/gs, (_, m) => latexToSpoken(m))
    .replace(/\\\[(.+?)\\\]/gs, (_, m) => latexToSpoken(m))
    // Fallback: strip raw LaTeX that appears outside delimiters
    .replace(/\\begin\{[^}]*\}[\s\S]*?\\end\{[^}]*\}/g, '')
    .replace(/\\(?:text|mathrm|textbf|textit)\{([^}]*)\}/g, '$1')
    .replace(/\\[a-zA-Z]+\{[^}]*\}/g, '')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}\\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const TABS = [
  { id: 'voice', label: '语音蒸馏' },
  { id: 'knowledge', label: '知识库' },
  { id: 'plans', label: '教学计划' },
  { id: 'blackboard', label: '板书' },
  { id: 'settings', label: '设置' },
];

function TabButton({ active, label, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        flex: 1,
        padding: '8px 0',
        fontSize: 12,
        fontWeight: active ? 600 : 400,
        color: active ? '#ccc' : '#666',
        background: active ? '#1a1a2e' : 'transparent',
        border: 'none',
        borderBottom: active ? '2px solid #5a8a5a' : '2px solid transparent',
        cursor: 'pointer',
        transition: 'all 0.15s',
      }}
    >
      {label}
    </button>
  );
}

export default function ControlPanel() {
  const tts = useTTS();
  const chat = useChat();
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [settings, setSettings] = useState(null);
  const [activeTab, setActiveTab] = useState(null);
  const [voiceParams, setVoiceParams] = useState({ rate: 1, pitch: 1, volume: 50, delay: 0 });
  const ttsEnabledRef = useRef(ttsEnabled);

  // Keep ref in sync
  useEffect(() => { ttsEnabledRef.current = ttsEnabled; }, [ttsEnabled]);

  // Load settings
  useEffect(() => {
    fetch('/api/settings')
      .then(r => r.json())
      .then(s => {
        setSettings(s);
        if (s.voice) setVoiceParams(prev => ({ ...prev, ...s.voice }));
      })
      .catch(console.error);
  }, []);

  /** Queue text for TTS, splitting by sentence boundaries */
  const queueTextForTTS = useCallback((text, params) => {
    const cleaned = cleanTextForTTS(text);
    if (!cleaned) return;
    const parts = cleaned.split(/(?<=[。！？\n])/g);
    let buf = '';
    for (const part of parts) {
      buf += part;
      if (buf.length >= 60) {
        tts.speakSegment(buf.trim(), params);
        buf = '';
      }
    }
    if (buf.trim().length >= 2) {
      tts.speakSegment(buf.trim(), params);
    }
  }, [tts]);

  // TTS: wait for full response, then queue text segments interleaved with board page flips
  useEffect(() => {
    chat.setChunkCallback((event) => {
      if (event.type === 'start') {
        tts.clearQueue();
        return;
      }

      if (event.type === 'done') {
        if (!ttsEnabledRef.current) return;

        const segments = event.segments;
        const boardPageSeq = event.boardPageSeq || [];

        if (segments && segments.length > 0 && boardPageSeq.length > 0) {
          // We have ordered segments with board transitions — sync TTS with board
          // Reset board to pre-response page before starting TTS
          const preResponsePage = event.preResponsePage;
          if (preResponsePage >= 0) {
            chat.setBoardPage(preResponsePage);
          }

          let boardIdx = 0;
          for (const seg of segments) {
            if (seg.type === 'board') {
              // Queue a board page navigation at this point in the TTS sequence
              const targetPage = boardPageSeq[boardIdx++];
              if (targetPage !== undefined) {
                tts.queueAction(() => chat.setBoardPage(targetPage));
              }
            } else if (seg.type === 'text') {
              queueTextForTTS(seg.content, voiceParams);
            }
          }
        } else {
          // Fallback: no segments, just play full text
          queueTextForTTS(event.text || '', voiceParams);
        }
      }
    });
  }, [chat, tts, voiceParams, queueTextForTTS]);

  // No-op handleResponseDone (TTS now handled by streaming callback)
  const handleResponseDone = () => {};

  // Click on a message to read from that point
  const handleReadFrom = useCallback((messageIndex) => {
    if (!ttsEnabled) return;
    tts.clearQueue();
    const msgs = chat.messages;
    // Read this message and all subsequent assistant messages
    for (let i = messageIndex; i < msgs.length; i++) {
      if (msgs[i].role === 'assistant' && msgs[i].content && !msgs[i].streaming) {
        const cleaned = cleanTextForTTS(msgs[i].content);
        if (cleaned.length >= 2) {
          tts.speakSegment(cleaned, voiceParams);
        }
      }
    }
  }, [ttsEnabled, chat.messages, tts, voiceParams]);

  return (
    <div style={{
      display: 'flex',
      gap: 0,
      height: '100vh',
      padding: '20px',
      boxSizing: 'border-box',
    }}>
      {/* Main: Chat + Tabs */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{ marginBottom: 4 }}>
          <h1 style={{ fontSize: 28, margin: 0 }}>
            DistillMe <span style={{ color: '#5a8a5a' }}>Teacher</span>
          </h1>
          <p style={{ color: '#888', fontSize: 14, marginBottom: 8, marginTop: 4 }}>
            AI教学控制台
          </p>
        </div>

        {/* Tab bar */}
        <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid #333', marginBottom: 10 }}>
          {TABS.map(tab => (
            <TabButton
              key={tab.id}
              active={activeTab === tab.id}
              label={tab.label}
              onClick={() => setActiveTab(activeTab === tab.id ? null : tab.id)}
            />
          ))}
        </div>

        {/* Tab content */}
        {TABS.map(tab => (
          <div
            key={tab.id}
            style={{
              background: '#1a1a2e',
              border: '1px solid #333',
              borderRadius: '0 0 8px 8px',
              borderTop: 'none',
              padding: 12,
              maxHeight: 320,
              overflowY: 'auto',
              marginBottom: 8,
              display: activeTab === tab.id ? 'block' : 'none',
            }}
          >
            {tab.id === 'voice' && (
              <>
                <VoiceControls params={voiceParams} onParamsChange={setVoiceParams} />
                <div style={{ borderTop: '1px solid #333', margin: '10px 0' }} />
                <DistillPanel currentSlug={settings?.persona?.slug || ''} />
              </>
            )}
            {tab.id === 'knowledge' && <KnowledgePanel currentSlug={settings?.persona?.slug || ''} />}
            {tab.id === 'plans' && <TeachingPlanPanel onStartLecture={(planId, sectionIndex) => chat.sendLecture(planId, sectionIndex)} />}
            {tab.id === 'blackboard' && <BlackboardPanel board={chat.board} />}
            {tab.id === 'settings' && <Settings />}
          </div>
        ))}

        {/* Chat area */}
        <ChatPanel
          chat={chat}
          ttsEnabled={ttsEnabled}
          onToggleTTS={() => { setTtsEnabled(!ttsEnabled); if (ttsEnabled) tts.stop(); }}
          onUserAction={tts.unlock}
          onResponseDone={handleResponseDone}
          onReadFrom={handleReadFrom}
          speaking={tts.speaking}
        />
      </div>

      {/* Right sidebar */}
      <ConversationSidebar
        conversations={chat.conversations}
        activeConvoId={chat.activeConvoId}
        onNew={chat.newConversation}
        onSwitch={chat.switchConversation}
        onDelete={chat.deleteConversation}
      />
    </div>
  );
}
