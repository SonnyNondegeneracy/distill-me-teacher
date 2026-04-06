import React, { useState, useEffect, useRef } from 'react';
import ChatPanel from './ChatPanel.jsx';
import ConversationSidebar from './ConversationSidebar.jsx';
import VoiceControls from './VoiceControls.jsx';
import Settings from './Settings.jsx';
import DistillPanel from './DistillPanel.jsx';
import KnowledgePanel from './KnowledgePanel.jsx';
import BlackboardPanel from './BlackboardPanel.jsx';
import useTTS from '../hooks/useTTS.js';
import useChat from '../hooks/useChat.js';

const TABS = [
  { id: 'voice', label: '语音' },
  { id: 'knowledge', label: '知识库' },
  { id: 'distill', label: '蒸馏' },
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
  const { speak, stop: stopTTS, speaking, unlock } = useTTS();
  const chat = useChat();
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [settings, setSettings] = useState(null);
  const [activeTab, setActiveTab] = useState(null);
  const [voiceParams, setVoiceParams] = useState({ rate: 1, pitch: 1, volume: 50, delay: 0 });
  const [blackboards, setBlackboards] = useState([]);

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

  // Collect blackboard events from chat messages
  useEffect(() => {
    const bbMsgs = chat.messages.filter(m => m.role === 'blackboard');
    if (bbMsgs.length > blackboards.length) {
      setBlackboards(bbMsgs.map(m => m.latex));
    }
  }, [chat.messages]);

  const handleResponseDone = (text) => {
    if (!ttsEnabled || !text) return;
    // Strip blackboard tags from TTS text
    const ttsText = text.replace(/<blackboard>[\s\S]*?<\/blackboard>/gi, '').trim();
    if (!ttsText) return;
    const delay = voiceParams.delay || 0;
    const doSpeak = () => speak(ttsText, voiceParams);
    if (delay > 0) setTimeout(doSpeak, delay);
    else doSpeak();
  };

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
            {tab.id === 'voice' && <VoiceControls params={voiceParams} onParamsChange={setVoiceParams} />}
            {tab.id === 'knowledge' && <KnowledgePanel currentSlug={settings?.persona?.slug || ''} />}
            {tab.id === 'distill' && <DistillPanel currentSlug={settings?.persona?.slug || ''} />}
            {tab.id === 'blackboard' && <BlackboardPanel blackboards={blackboards} />}
            {tab.id === 'settings' && <Settings />}
          </div>
        ))}

        {/* Chat area */}
        <ChatPanel
          chat={chat}
          ttsEnabled={ttsEnabled}
          onToggleTTS={() => { setTtsEnabled(!ttsEnabled); if (ttsEnabled) stopTTS(); }}
          onUserAction={unlock}
          onResponseDone={handleResponseDone}
          speaking={speaking}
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
