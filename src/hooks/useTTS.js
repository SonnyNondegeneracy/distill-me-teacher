/**
 * useTTS.js — TTS audio playback for teaching
 *
 * Stripped of expression/action callbacks from vtuber version.
 */

import { useState, useRef, useCallback } from 'react';

export default function useTTS() {
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef(null);

  const speak = useCallback(async (text, params = {}, onAudio) => {
    if (!text) return;

    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          rate: params.rate,
          pitch: params.pitch,
          volume: params.volume,
        }),
      });

      if (!resp.ok) {
        console.error('TTS error:', resp.status);
        return;
      }

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;

      if (audio.src?.startsWith('blob:')) {
        URL.revokeObjectURL(audio.src);
      }

      audio.src = url;
      audio.volume = 1;

      setSpeaking(true);
      onAudio?.(audio);

      audio.onended = () => {
        setSpeaking(false);
        URL.revokeObjectURL(url);
      };
      audio.onerror = () => {
        setSpeaking(false);
        URL.revokeObjectURL(url);
      };

      // Safari unlock
      await audio.play().catch(() => {
        setSpeaking(false);
        URL.revokeObjectURL(url);
      });
    } catch (err) {
      console.error('TTS speak error:', err);
      setSpeaking(false);
    }
  }, []);

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      if (audioRef.current.src?.startsWith('blob:')) {
        URL.revokeObjectURL(audioRef.current.src);
      }
    }
    setSpeaking(false);
  }, []);

  const unlock = useCallback(() => {
    // Safari requires user gesture to unlock audio
    if (audioRef.current) {
      audioRef.current.play().catch(() => {});
      audioRef.current.pause();
    }
  }, []);

  return { speak, stop, speaking, audioRef, unlock };
}
