/**
 * useTTS.js — TTS audio playback with queue support for streaming
 *
 * speakSegment() queues segments and plays them sequentially.
 * clearQueue() stops playback and empties the queue.
 */

import { useState, useRef, useCallback } from 'react';

export default function useTTS() {
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef(null);
  const queueRef = useRef([]);
  const playingRef = useRef(false);
  const stoppedRef = useRef(false);

  const playNext = useCallback(() => {
    if (queueRef.current.length === 0) {
      playingRef.current = false;
      setSpeaking(false);
      return;
    }

    const item = queueRef.current.shift();

    // Non-audio action (e.g., board page flip) — execute and continue
    if (item.action) {
      try { item.action(); } catch {}
      playNext();
      return;
    }

    const { text, params } = item;
    playingRef.current = true;
    setSpeaking(true);
    stoppedRef.current = false;

    fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        rate: params?.rate,
        pitch: params?.pitch,
        volume: params?.volume,
      }),
    })
      .then(resp => {
        if (!resp.ok) throw new Error(`TTS ${resp.status}`);
        return resp.blob();
      })
      .then(blob => {
        if (stoppedRef.current) return;

        const url = URL.createObjectURL(blob);
        if (!audioRef.current) audioRef.current = new Audio();
        const audio = audioRef.current;

        if (audio.src?.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = url;
        audio.volume = 1;

        audio.onended = () => {
          URL.revokeObjectURL(url);
          playNext();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          playNext();
        };

        audio.play().catch(() => {
          URL.revokeObjectURL(url);
          playNext();
        });
      })
      .catch(err => {
        console.error('TTS segment error:', err);
        playNext();
      });
  }, []);

  const speakSegment = useCallback((text, params = {}) => {
    if (!text?.trim()) return;
    queueRef.current.push({ text, params });
    if (!playingRef.current) {
      playNext();
    }
  }, [playNext]);

  const queueAction = useCallback((action) => {
    if (typeof action !== 'function') return;
    queueRef.current.push({ action });
    if (!playingRef.current) {
      playNext();
    }
  }, [playNext]);

  const clearQueue = useCallback(() => {
    queueRef.current = [];
    stoppedRef.current = true;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      if (audioRef.current.src?.startsWith('blob:')) {
        URL.revokeObjectURL(audioRef.current.src);
      }
    }
    playingRef.current = false;
    setSpeaking(false);
  }, []);

  // Legacy speak() — clears queue and speaks full text as single segment
  const speak = useCallback((text, params = {}) => {
    clearQueue();
    speakSegment(text, params);
  }, [clearQueue, speakSegment]);

  const stop = useCallback(() => {
    clearQueue();
  }, [clearQueue]);

  const unlock = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.play().catch(() => {});
      audioRef.current.pause();
    }
  }, []);

  return { speak, speakSegment, queueAction, clearQueue, stop, speaking, audioRef, unlock };
}
