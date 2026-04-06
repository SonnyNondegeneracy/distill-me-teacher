import React, { useState, useRef, useEffect } from 'react';

const styles = {
  container: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
  messages: {
    flex: 1, overflowY: 'auto', padding: '12px 0',
    display: 'flex', flexDirection: 'column', gap: 10,
  },
  userMsg: {
    alignSelf: 'flex-end', background: '#3a5a3a', padding: '10px 16px',
    borderRadius: '16px 16px 4px 16px', maxWidth: '70%', fontSize: 15, lineHeight: 1.5,
  },
  assistantMsg: {
    alignSelf: 'flex-start', background: '#2a2a4a', padding: '10px 16px',
    borderRadius: '16px 16px 16px 4px', maxWidth: '80%', fontSize: 15, lineHeight: 1.6,
    whiteSpace: 'pre-wrap',
  },
  systemMsg: {
    alignSelf: 'center', color: '#ff6b6b', fontSize: 13,
    padding: '6px 14px', background: '#2a1a1a', borderRadius: 8,
  },
  blackboardMsg: {
    alignSelf: 'center', background: '#1a1a2e', border: '1px solid #333',
    borderRadius: 8, padding: 8, maxWidth: '90%',
  },
  inputBar: { display: 'flex', gap: 8, padding: '12px 0', borderTop: '1px solid #333' },
  input: {
    flex: 1, padding: '12px 16px', background: '#2a2a4a', border: '1px solid #444',
    borderRadius: 8, color: '#e0e0e0', fontSize: 15, outline: 'none',
  },
  sendBtn: {
    padding: '12px 24px', background: '#3a6a3a', border: 'none',
    borderRadius: 8, color: '#fff', cursor: 'pointer', fontSize: 15,
  },
  statusBar: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 0', borderBottom: '1px solid #333',
  },
};

export default function ChatPanel({
  chat, ttsEnabled = true, onToggleTTS, onUserAction, onResponseDone, speaking,
}) {
  const { messages, connected, streaming, sendMessage } = chat;
  const [input, setInput] = useState('');
  const messagesEndRef = useRef(null);
  const lastDoneTextRef = useRef('');
  const [blackboardImages, setBlackboardImages] = useState({});

  // Notify parent when assistant message completes
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role === 'assistant' && !last.streaming && last.content
        && last.content !== lastDoneTextRef.current) {
      lastDoneTextRef.current = last.content;
      onResponseDone?.(last.content);
    }
  }, [messages, onResponseDone]);

  // Compile blackboard LaTeX
  useEffect(() => {
    messages.forEach((m, i) => {
      if (m.role === 'blackboard' && m.latex && !blackboardImages[i]) {
        fetch('/api/blackboard/compile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ latex: m.latex }),
        })
          .then(r => r.json())
          .then(data => {
            if (data.imageUrl) {
              setBlackboardImages(prev => ({ ...prev, [i]: data.imageUrl }));
            }
          })
          .catch(console.error);
      }
    });
  }, [messages]);

  const handleSend = () => {
    const text = input.trim();
    if (!text || streaming) return;
    onUserAction?.();
    sendMessage(text);
    setInput('');
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  return (
    <div style={styles.container}>
      {/* Status bar */}
      <div style={styles.statusBar}>
        <span style={{ fontSize: 12, color: '#666' }}>
          {connected ? '● 已连接' : '○ 未连接'}
          {streaming && ' — 思考中...'}
          {speaking && ' — 朗读中...'}
        </span>
        <div style={{ flex: 1 }} />
        {onToggleTTS && (
          <span
            style={{ cursor: 'pointer', userSelect: 'none', fontSize: 16 }}
            onClick={onToggleTTS}
            title={ttsEnabled ? '语音开启' : '语音关闭'}
          >
            {ttsEnabled ? '\uD83D\uDD0A' : '\uD83D\uDD07'}
          </span>
        )}
      </div>

      {/* Messages */}
      <div style={styles.messages}>
        {messages.length === 0 && (
          <div style={{ color: '#555', textAlign: 'center', marginTop: 40, fontSize: 13 }}>
            向教学分身提问开始学习
          </div>
        )}
        {messages.map((m, i) => {
          if (m.role === 'blackboard') {
            return (
              <div key={i} style={styles.blackboardMsg}>
                {blackboardImages[i] ? (
                  <img
                    src={blackboardImages[i]}
                    alt="板书"
                    style={{ maxWidth: '100%', borderRadius: 4 }}
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                ) : (
                  <div style={{ fontSize: 12, color: '#888', textAlign: 'center', padding: 16 }}>
                    编译板书中...
                  </div>
                )}
              </div>
            );
          }
          return (
            <div key={i} style={
              m.role === 'user' ? styles.userMsg :
              m.role === 'assistant' ? styles.assistantMsg :
              styles.systemMsg
            }>
              {m.content || (m.streaming ? '...' : '')}
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div style={styles.inputBar}>
        <input
          style={styles.input}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
          placeholder="输入问题..."
          disabled={!connected}
        />
        <button
          style={{ ...styles.sendBtn, opacity: streaming ? 0.5 : 1 }}
          onClick={handleSend}
          disabled={streaming || !connected}
        >
          提问
        </button>
      </div>
    </div>
  );
}
