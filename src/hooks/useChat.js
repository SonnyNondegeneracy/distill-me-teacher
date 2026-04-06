/**
 * useChat.js — WebSocket chat + blackboard state management for teaching
 */

import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;

export default function useChat() {
  const [messages, setMessages] = useState([]);
  const [connected, setConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [activeConvoId, setActiveConvoId] = useState(null);

  // Blackboard state: pages array + current page index
  const [board, setBoard] = useState({ pages: [], currentPage: -1 });

  const wsRef = useRef(null);
  const streamBufRef = useRef('');
  const chunkCallbackRef = useRef(null);
  const activeConvoIdRef = useRef(null);
  // Track board page sequence during a response for TTS sync
  const boardPageSeqRef = useRef([]);
  const preResponsePageRef = useRef(-1);

  // Keep ref in sync for use in callbacks
  useEffect(() => { activeConvoIdRef.current = activeConvoId; }, [activeConvoId]);

  // Load conversations from localStorage
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('teacher-conversations') || '[]');
      if (saved.length > 0) {
        setConversations(saved);
        setActiveConvoId(saved[0].id);
        setMessages(saved[0].messages || []);
        // Restore board from conversation
        const savedBoard = saved[0].board;
        if (savedBoard?.pages?.length > 0) {
          setBoard(savedBoard);
        }
      } else {
        const id = Date.now().toString();
        const newConvo = { id, title: '新对话', messages: [], board: { pages: [], currentPage: -1 }, createdAt: new Date().toISOString() };
        setConversations([newConvo]);
        setActiveConvoId(id);
      }
    } catch {
      const id = Date.now().toString();
      setConversations([{ id, title: '新对话', messages: [], board: { pages: [], currentPage: -1 }, createdAt: new Date().toISOString() }]);
      setActiveConvoId(id);
    }
  }, []);

  const saveConversations = useCallback((convos) => {
    try {
      localStorage.setItem('teacher-conversations', JSON.stringify(convos));
    } catch {}
  }, []);

  // Compile blackboard latex and update board state
  const handleBlackboardEvent = useCallback((action, latex, precompiledImageUrl) => {
    // Helper: record the resulting page index for TTS sync
    const recordPage = (prev, next) => {
      if (next.currentPage !== prev.currentPage || next.pages.length !== prev.pages.length) {
        boardPageSeqRef.current.push(next.currentPage);
      }
    };

    if (action === 'back') {
      setBoard(prev => {
        const next = { ...prev, currentPage: Math.max(0, prev.currentPage - 1) };
        recordPage(prev, next);
        return next;
      });
      return;
    }

    // If server already compiled (e.g., image-based blackboard), skip client compile
    if (precompiledImageUrl) {
      if (action === 'new') {
        setBoard(prev => {
          const next = {
            pages: [...prev.pages, { imageUrl: precompiledImageUrl, latex }],
            currentPage: prev.pages.length,
          };
          recordPage(prev, next);
          return next;
        });
      } else {
        setBoard(prev => {
          let next;
          if (prev.pages.length === 0) {
            next = { pages: [{ imageUrl: precompiledImageUrl, latex }], currentPage: 0 };
          } else {
            const pages = [...prev.pages];
            pages[prev.currentPage] = { imageUrl: precompiledImageUrl, latex };
            next = { ...prev, pages };
          }
          recordPage(prev, next);
          return next;
        });
      }
      return;
    }

    if (!latex) return;

    // Compile the latex
    fetch('/api/blackboard/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latex }),
    })
      .then(r => r.json())
      .then(data => {
        if (!data.imageUrl) {
          console.error('Blackboard compile error:', data.error);
          return;
        }

        if (action === 'new') {
          setBoard(prev => {
            const next = {
              pages: [...prev.pages, { imageUrl: data.imageUrl, latex }],
              currentPage: prev.pages.length,
            };
            recordPage(prev, next);
            return next;
          });
        } else {
          setBoard(prev => {
            let next;
            if (prev.pages.length === 0) {
              next = { pages: [{ imageUrl: data.imageUrl, latex }], currentPage: 0 };
            } else {
              const pages = [...prev.pages];
              pages[prev.currentPage] = { imageUrl: data.imageUrl, latex };
              next = { ...prev, pages };
            }
            recordPage(prev, next);
            return next;
          });
        }
      })
      .catch(err => console.error('Blackboard fetch error:', err));
  }, []);

  // Persist board state into active conversation
  useEffect(() => {
    if (!activeConvoIdRef.current) return;
    const convoId = activeConvoIdRef.current;
    setConversations(prev => {
      const next = prev.map(c =>
        c.id === convoId ? { ...c, board } : c
      );
      saveConversations(next);
      return next;
    });
  }, [board, saveConversations]);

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
              // Snapshot current board page before response adds new ones
              setBoard(prev => {
                preResponsePageRef.current = prev.currentPage;
                return prev;
              });
              boardPageSeqRef.current = [];
              setMessages(prev => [...prev, { role: 'assistant', content: '', streaming: true }]);
              chunkCallbackRef.current?.({ type: 'start' });
              break;

            case 'chunk':
              streamBufRef.current += data.text;
              setMessages(prev => {
                const idx = prev.findIndex(m => m.streaming);
                if (idx === -1) return prev;
                const next = [...prev];
                next[idx] = { ...next[idx], content: streamBufRef.current };
                return next;
              });
              chunkCallbackRef.current?.({ type: 'chunk', text: streamBufRef.current });
              break;

            case 'response_done':
            case 'done':
              setStreaming(false);
              setMessages(prev => {
                const idx = prev.findIndex(m => m.streaming);
                if (idx === -1) return prev;
                const next = [...prev];
                next[idx] = { role: 'assistant', content: data.fullText };
                return next;
              });
              chunkCallbackRef.current?.({
                type: 'done',
                text: data.fullText,
                segments: data.segments,
                boardPageSeq: boardPageSeqRef.current,
                preResponsePage: preResponsePageRef.current,
              });
              break;

            case 'blackboard':
              handleBlackboardEvent(data.action || 'write', data.latex || '', data.imageUrl);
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
  }, [handleBlackboardEvent]);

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

  const sendLecture = useCallback((planId, sectionIndex = 0) => {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    setMessages(prev => [...prev, { role: 'system', content: `开始讲课 (第${sectionIndex + 1}节)...` }]);
    wsRef.current.send(JSON.stringify({
      type: 'lecture',
      planId,
      sectionIndex,
    }));
  }, []);

  // Board navigation
  const boardPrev = useCallback(() => {
    setBoard(prev => ({ ...prev, currentPage: Math.max(0, prev.currentPage - 1) }));
  }, []);
  const boardNext = useCallback(() => {
    setBoard(prev => ({ ...prev, currentPage: Math.min(prev.pages.length - 1, prev.currentPage + 1) }));
  }, []);

  const newConversation = useCallback(() => {
    const id = Date.now().toString();
    const convo = { id, title: '新对话', messages: [], board: { pages: [], currentPage: -1 }, createdAt: new Date().toISOString() };
    setConversations(prev => {
      const next = [convo, ...prev];
      saveConversations(next);
      return next;
    });
    setActiveConvoId(id);
    setMessages([]);
    setBoard({ pages: [], currentPage: -1 });
  }, [saveConversations]);

  const switchConversation = useCallback((id) => {
    const convo = conversations.find(c => c.id === id);
    if (convo) {
      setActiveConvoId(id);
      setMessages(convo.messages || []);
      setBoard(convo.board?.pages?.length > 0 ? convo.board : { pages: [], currentPage: -1 });
    }
  }, [conversations]);

  const deleteConversation = useCallback((id) => {
    setConversations(prev => {
      const next = prev.filter(c => c.id !== id);
      saveConversations(next);
      if (id === activeConvoId && next.length > 0) {
        setActiveConvoId(next[0].id);
        setMessages(next[0].messages || []);
        setBoard(next[0].board?.pages?.length > 0 ? next[0].board : { pages: [], currentPage: -1 });
      } else if (next.length === 0) {
        const newId = Date.now().toString();
        const newConvo = { id: newId, title: '新对话', messages: [], board: { pages: [], currentPage: -1 }, createdAt: new Date().toISOString() };
        saveConversations([newConvo]);
        setActiveConvoId(newId);
        setMessages([]);
        setBoard({ pages: [], currentPage: -1 });
        return [newConvo];
      }
      return next;
    });
  }, [activeConvoId, saveConversations]);

  const setChunkCallback = useCallback((fn) => {
    chunkCallbackRef.current = fn;
  }, []);

  // Direct page navigation for TTS sync
  const setBoardPage = useCallback((pageIndex) => {
    setBoard(prev => ({
      ...prev,
      currentPage: Math.max(0, Math.min(prev.pages.length - 1, pageIndex)),
    }));
  }, []);

  return {
    messages,
    connected,
    streaming,
    sendMessage,
    sendLecture,
    board,
    boardPrev,
    boardNext,
    setBoardPage,
    conversations,
    activeConvoId,
    newConversation,
    switchConversation,
    deleteConversation,
    setChunkCallback,
  };
}
