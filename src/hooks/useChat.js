/**
 * useChat.js — WebSocket chat state management for teaching
 *
 * Stripped of livestream functionality from vtuber version.
 */

import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = `ws://${location.host}/ws`;

export default function useChat() {
  const [messages, setMessages] = useState([]);
  const [connected, setConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [activeConvoId, setActiveConvoId] = useState(null);
  const wsRef = useRef(null);
  const streamBufRef = useRef('');

  // Load conversations from localStorage
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('teacher-conversations') || '[]');
      if (saved.length > 0) {
        setConversations(saved);
        setActiveConvoId(saved[0].id);
        setMessages(saved[0].messages || []);
      } else {
        const id = Date.now().toString();
        const newConvo = { id, title: '新对话', messages: [], createdAt: new Date().toISOString() };
        setConversations([newConvo]);
        setActiveConvoId(id);
      }
    } catch {
      const id = Date.now().toString();
      setConversations([{ id, title: '新对话', messages: [], createdAt: new Date().toISOString() }]);
      setActiveConvoId(id);
    }
  }, []);

  // Save conversations to localStorage
  const saveConversations = useCallback((convos) => {
    try {
      localStorage.setItem('teacher-conversations', JSON.stringify(convos));
    } catch {}
  }, []);

  // WebSocket connection
  useEffect(() => {
    let ws;
    let reconnectTimer;

    function connect() {
      ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        reconnectTimer = setTimeout(connect, 3000);
      };
      ws.onerror = () => ws.close();

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          switch (data.type) {
            case 'response_start':
              setStreaming(true);
              streamBufRef.current = '';
              setMessages(prev => [...prev, { role: 'assistant', content: '', streaming: true }]);
              break;

            case 'chunk':
              streamBufRef.current += data.text;
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) {
                  next[next.length - 1] = { ...last, content: streamBufRef.current };
                }
                return next;
              });
              break;

            case 'response_done':
            case 'done':
              setStreaming(false);
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) {
                  next[next.length - 1] = { role: 'assistant', content: data.fullText };
                }
                return next;
              });
              break;

            case 'blackboard':
              // Append blackboard event as a special message
              setMessages(prev => [...prev, { role: 'blackboard', latex: data.latex }]);
              break;

            case 'error':
              setStreaming(false);
              setMessages(prev => [...prev, { role: 'system', content: data.message }]);
              break;
          }
        } catch {}
      };
    }

    connect();
    return () => {
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // Persist messages to active conversation
  useEffect(() => {
    if (!activeConvoId || messages.some(m => m.streaming)) return;
    setConversations(prev => {
      const next = prev.map(c =>
        c.id === activeConvoId
          ? { ...c, messages, title: messages.find(m => m.role === 'user')?.content?.slice(0, 20) || c.title }
          : c
      );
      saveConversations(next);
      return next;
    });
  }, [messages, activeConvoId, saveConversations]);

  const sendMessage = useCallback((text, opts = {}) => {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    setMessages(prev => [...prev, { role: 'user', content: text }]);
    wsRef.current.send(JSON.stringify({
      type: 'chat',
      message: text,
      mode: opts.mode || 'full',
      phase: opts.phase || 'middle',
      ...opts,
    }));
  }, []);

  const newConversation = useCallback(() => {
    const id = Date.now().toString();
    const convo = { id, title: '新对话', messages: [], createdAt: new Date().toISOString() };
    setConversations(prev => {
      const next = [convo, ...prev];
      saveConversations(next);
      return next;
    });
    setActiveConvoId(id);
    setMessages([]);
  }, [saveConversations]);

  const switchConversation = useCallback((id) => {
    const convo = conversations.find(c => c.id === id);
    if (convo) {
      setActiveConvoId(id);
      setMessages(convo.messages || []);
    }
  }, [conversations]);

  const deleteConversation = useCallback((id) => {
    setConversations(prev => {
      const next = prev.filter(c => c.id !== id);
      saveConversations(next);
      if (id === activeConvoId && next.length > 0) {
        setActiveConvoId(next[0].id);
        setMessages(next[0].messages || []);
      } else if (next.length === 0) {
        const newId = Date.now().toString();
        const newConvo = { id: newId, title: '新对话', messages: [], createdAt: new Date().toISOString() };
        saveConversations([newConvo]);
        setActiveConvoId(newId);
        setMessages([]);
        return [newConvo];
      }
      return next;
    });
  }, [activeConvoId, saveConversations]);

  return {
    messages,
    connected,
    streaming,
    sendMessage,
    conversations,
    activeConvoId,
    newConversation,
    switchConversation,
    deleteConversation,
  };
}
