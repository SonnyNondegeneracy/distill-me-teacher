import React, { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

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
  },
  systemMsg: {
    alignSelf: 'center', color: '#ff6b6b', fontSize: 13,
    padding: '6px 14px', background: '#2a1a1a', borderRadius: 8,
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
  viewBtn: {
    fontSize: 12, padding: '3px 10px', border: '1px solid #444',
    borderRadius: 4, cursor: 'pointer', background: 'transparent', color: '#888',
  },
  viewBtnActive: {
    fontSize: 12, padding: '3px 10px', border: '1px solid #5a8a5a',
    borderRadius: 4, cursor: 'pointer', background: '#2a3a2a', color: '#8a8',
  },
  boardContainer: {
    flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', padding: 12, minHeight: 0,
  },
  boardNav: {
    display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0',
  },
  boardNavBtn: {
    fontSize: 14, padding: '4px 12px', border: '1px solid #444',
    borderRadius: 4, cursor: 'pointer', background: '#1a1a2e', color: '#aaa',
  },
};

/** Strip leftover tags from display text and normalize math notation */
function cleanText(text) {
  if (!text) return '';
  return text
    .replace(/<blackboard[\s\S]*?<\/blackboard>/gi, '')
    .replace(/<blackboard[^>]*\/>/gi, '')
    .replace(/<blackboard-image[\s\S]*?<\/blackboard-image>/gi, '')
    .replace(/<blackboard-image[^>]*\/>/gi, '')
    .replace(/<student-error[\s\S]*?<\/student-error>/gi, '')
    .replace(/<student-preference[\s\S]*?<\/student-preference>/gi, '')
    .replace(/<student-mastery[\s\S]*?<\/student-mastery>/gi, '')
    // Convert \(...\) → $...$ and \[...\] → $$...$$ for remark-math
    .replace(/\\\((.+?)\\\)/gs, (_, m) => `$${m}$`)
    .replace(/\\\[(.+?)\\\]/gs, (_, m) => `$$${m}$$`)
    .trim();
}

/** Render markdown with math support */
function MarkdownContent({ text }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        table: ({ children }) => (
          <table style={{ borderCollapse: 'collapse', margin: '8px 0', fontSize: 14 }}>{children}</table>
        ),
        th: ({ children }) => (
          <th style={{ border: '1px solid #444', padding: '4px 8px', background: '#1a1a2e' }}>{children}</th>
        ),
        td: ({ children }) => (
          <td style={{ border: '1px solid #444', padding: '4px 8px' }}>{children}</td>
        ),
        code: ({ className, children, ...props }) => {
          const isBlock = /language-/.test(className || '');
          return isBlock
            ? <code style={{ display: 'block', background: '#0d0d1a', padding: 10, borderRadius: 6, fontSize: 13, overflowX: 'auto' }} className={className} {...props}>{children}</code>
            : <code style={{ background: '#1a1a2e', padding: '2px 6px', borderRadius: 4, fontSize: 13 }} {...props}>{children}</code>;
        },
        h1: ({ children }) => <h1 style={{ fontSize: 18, margin: '12px 0 6px', color: '#ddd' }}>{children}</h1>,
        h2: ({ children }) => <h2 style={{ fontSize: 16, margin: '10px 0 4px', color: '#ccc' }}>{children}</h2>,
        h3: ({ children }) => <h3 style={{ fontSize: 15, margin: '8px 0 4px', color: '#bbb' }}>{children}</h3>,
        ul: ({ children }) => <ul style={{ paddingLeft: 20, margin: '4px 0' }}>{children}</ul>,
        ol: ({ children }) => <ol style={{ paddingLeft: 20, margin: '4px 0' }}>{children}</ol>,
        li: ({ children }) => <li style={{ marginBottom: 2 }}>{children}</li>,
        blockquote: ({ children }) => (
          <blockquote style={{ borderLeft: '3px solid #5a8a5a', paddingLeft: 12, margin: '6px 0', color: '#aaa' }}>{children}</blockquote>
        ),
        hr: () => <hr style={{ border: 'none', borderTop: '1px solid #333', margin: '8px 0' }} />,
        p: ({ children }) => <p style={{ margin: '4px 0' }}>{children}</p>,
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export default function ChatPanel({
  chat, ttsEnabled = true, onToggleTTS, onUserAction, onResponseDone, onReadFrom, speaking,
}) {
  const { messages, connected, streaming, sendMessage, board, boardPrev, boardNext } = chat;
  const [input, setInput] = useState('');
  const [viewMode, setViewMode] = useState('chat'); // 'chat' or 'board'
  const messagesEndRef = useRef(null);
  const lastDoneTextRef = useRef('');

  // Auto-switch to board view when blackboard event arrives
  const prevPageCountRef = useRef(0);
  useEffect(() => {
    if (board.pages.length > prevPageCountRef.current) {
      setViewMode('board');
    }
    prevPageCountRef.current = board.pages.length;
  }, [board.pages.length]);

  // Notify parent when assistant message completes
  useEffect(() => {
    let latestAssistant = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant' && !messages[i].streaming && messages[i].content) {
        latestAssistant = messages[i];
        break;
      }
    }
    if (latestAssistant && latestAssistant.content !== lastDoneTextRef.current) {
      lastDoneTextRef.current = latestAssistant.content;
      onResponseDone?.(latestAssistant.content);
    }
  }, [messages, onResponseDone]);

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

  const currentBoardPage = board.pages[board.currentPage];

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
        <button
          style={viewMode === 'chat' ? styles.viewBtnActive : styles.viewBtn}
          onClick={() => setViewMode('chat')}
        >
          对话
        </button>
        <button
          style={viewMode === 'board' ? styles.viewBtnActive : styles.viewBtn}
          onClick={() => setViewMode('board')}
        >
          板书{board.pages.length > 0 ? ` (${board.currentPage + 1}/${board.pages.length})` : ''}
        </button>
        {onToggleTTS && (
          <span
            style={{ cursor: 'pointer', userSelect: 'none', fontSize: 16, marginLeft: 4 }}
            onClick={onToggleTTS}
            title={ttsEnabled ? '语音开启' : '语音关闭'}
          >
            {ttsEnabled ? '\uD83D\uDD0A' : '\uD83D\uDD07'}
          </span>
        )}
      </div>

      {/* Board view */}
      {viewMode === 'board' ? (
        <div style={styles.boardContainer}>
          {board.pages.length === 0 ? (
            <div style={{ color: '#555', fontSize: 13 }}>暂无板书</div>
          ) : (
            <>
              <div style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: '100%', overflow: 'auto', minHeight: 0,
              }}>
                {currentBoardPage?.imageUrl ? (
                  <img
                    src={currentBoardPage.imageUrl}
                    alt="板书"
                    style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 4 }}
                  />
                ) : (
                  <div style={{ color: '#888', fontSize: 13 }}>编译中...</div>
                )}
              </div>
              {board.pages.length > 1 && (
                <div style={styles.boardNav}>
                  <button
                    style={{ ...styles.boardNavBtn, opacity: board.currentPage > 0 ? 1 : 0.3 }}
                    onClick={boardPrev}
                    disabled={board.currentPage <= 0}
                  >
                    ← 上一页
                  </button>
                  <span style={{ fontSize: 12, color: '#666' }}>
                    {board.currentPage + 1} / {board.pages.length}
                  </span>
                  <button
                    style={{ ...styles.boardNavBtn, opacity: board.currentPage < board.pages.length - 1 ? 1 : 0.3 }}
                    onClick={boardNext}
                    disabled={board.currentPage >= board.pages.length - 1}
                  >
                    下一页 →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        /* Chat view */
        <div style={styles.messages}>
          {messages.length === 0 && (
            <div style={{ color: '#555', textAlign: 'center', marginTop: 40, fontSize: 13 }}>
              向教学分身提问开始学习
            </div>
          )}
          {messages.map((m, i) => {
            if (m.role === 'assistant') {
              const displayText = m.streaming ? (m.content || '...') : cleanText(m.content);
              return (
                <div
                  key={i}
                  style={{ ...styles.assistantMsg, cursor: m.streaming ? 'default' : 'pointer' }}
                  onClick={() => { if (!m.streaming) onReadFrom?.(i); }}
                  title={m.streaming ? '' : '点击从这里开始朗读'}
                >
                  {m.streaming ? (
                    <span style={{ whiteSpace: 'pre-wrap' }}>{displayText}</span>
                  ) : (
                    <MarkdownContent text={displayText || ''} />
                  )}
                </div>
              );
            }
            return (
              <div key={i} style={m.role === 'user' ? styles.userMsg : styles.systemMsg}>
                {m.content || ''}
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>
      )}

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
