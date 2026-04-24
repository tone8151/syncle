'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import PersonaOrb, { type OrbState } from '@/components/PersonaOrb';

type Message = { role: 'user' | 'assistant'; content: string };
type VoiceMode = 'off' | 'ptt' | 'always';

type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: unknown) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function getRecognitionCtor(): (new () => SR) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SR;
    webkitSpeechRecognition?: new () => SR;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function pickJaVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined') return null;
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang.toLowerCase().startsWith('ja')) ?? null;
}

const MODE_COLOR: Record<VoiceMode, string> = {
  off: '#4a4f5a',
  ptt: '#c5d4ff',
  always: '#ffb27a',
};

export default function Page() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('off');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(true);
  const [pulse, setPulse] = useState(0);

  const recognitionRef = useRef<SR | null>(null);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const voiceModeRef = useRef<VoiceMode>('off');
  const streamingRef = useRef(false);
  const speakingRef = useRef(false);
  const listeningRef = useRef(false);
  const sendRef = useRef<(text: string) => void>(() => {});
  const messagesRef = useRef<Message[]>([]);

  useEffect(() => { voiceModeRef.current = voiceMode; }, [voiceMode]);
  useEffect(() => { streamingRef.current = streaming; }, [streaming]);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);
  useEffect(() => { listeningRef.current = listening; }, [listening]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages]);

  const cancelSpeak = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try { rec.stop(); } catch {}
  }, []);

  const startListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    if (listeningRef.current || speakingRef.current || streamingRef.current) return;
    try {
      rec.start();
      setListening(true);
    } catch {}
  }, []);

  const speak = useCallback((text: string, onDone?: () => void) => {
    const trimmed = text.trim();
    if (!trimmed) { onDone?.(); return; }
    const utt = new SpeechSynthesisUtterance(trimmed);
    utt.lang = 'ja-JP';
    if (voiceRef.current) utt.voice = voiceRef.current;
    utt.onstart = () => setSpeaking(true);
    utt.onend = () => { setSpeaking(false); onDone?.(); };
    utt.onerror = () => { setSpeaking(false); onDone?.(); };
    utt.onboundary = () => setPulse((p) => p + 1);
    window.speechSynthesis.speak(utt);
  }, []);

  const sendMessage = useCallback(async (text: string) => {
    const t = text.trim();
    if (!t || streamingRef.current) return;
    cancelSpeak();
    stopListening();

    const nextMessages: Message[] = [...messagesRef.current, { role: 'user', content: t }];
    messagesRef.current = nextMessages;
    setMessages([...nextMessages, { role: 'assistant', content: '' }]);
    setInput('');
    setStreaming(true);

    const voiceOn = voiceModeRef.current !== 'off';
    let buffer = '';
    let spokenUpTo = 0;

    const flushSentences = (final: boolean) => {
      if (!voiceOn) return;
      const pending = buffer.slice(spokenUpTo);
      if (!pending) return;
      if (final) {
        speak(pending, () => {
          if (voiceModeRef.current === 'always') startListening();
        });
        spokenUpTo = buffer.length;
        return;
      }
      const re = /[。！？!?\n]/g;
      let lastEnd = -1;
      let match: RegExpExecArray | null;
      while ((match = re.exec(pending)) !== null) {
        lastEnd = match.index + 1;
      }
      if (lastEnd > 0) {
        const chunk = pending.slice(0, lastEnd);
        speak(chunk);
        spokenUpTo += lastEnd;
      }
    };

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: nextMessages }),
      });
      if (!res.body) throw new Error('no response body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;
        setMessages((m) => {
          const copy = m.slice();
          const last = copy[copy.length - 1];
          if (last?.role === 'assistant') {
            copy[copy.length - 1] = { ...last, content: last.content + chunk };
          }
          return copy;
        });
        flushSentences(false);
      }
      flushSentences(true);
      if (voiceOn && spokenUpTo === 0 && voiceModeRef.current === 'always') {
        startListening();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setMessages((m) => {
        const copy = m.slice();
        const last = copy[copy.length - 1];
        if (last?.role === 'assistant') {
          copy[copy.length - 1] = { ...last, content: `[error] ${msg}` };
        }
        return copy;
      });
    } finally {
      setStreaming(false);
    }
  }, [cancelSpeak, stopListening, speak, startListening]);

  useEffect(() => { sendRef.current = sendMessage; }, [sendMessage]);

  useEffect(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) { setVoiceSupported(false); return; }

    const rec = new Ctor();
    rec.lang = 'ja-JP';
    rec.continuous = false;
    rec.interimResults = false;

    rec.onresult = (e) => {
      const ev = e as { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
      let text = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) text += r[0].transcript;
      }
      text = text.trim();
      if (text) sendRef.current(text);
    };
    rec.onend = () => {
      setListening(false);
      if (voiceModeRef.current === 'always' && !streamingRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (voiceModeRef.current === 'always' && !listeningRef.current && !streamingRef.current && !speakingRef.current) {
            try { recognitionRef.current?.start(); setListening(true); } catch {}
          }
        }, 150);
      }
    };
    rec.onerror = () => { setListening(false); };
    recognitionRef.current = rec;

    const loadVoices = () => { voiceRef.current = pickJaVoice(); };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;

    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      try { rec.abort(); } catch {}
      window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (voiceMode === 'always') {
      if (!streamingRef.current && !speakingRef.current && !listeningRef.current) {
        startListening();
      }
    } else {
      stopListening();
    }
    if (voiceMode === 'off') cancelSpeak();
  }, [voiceMode, startListening, stopListening, cancelSpeak]);

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const t = input.trim();
      if (t) sendMessage(t);
    }
  }

  function cycleMode() {
    cancelSpeak();
    stopListening();
    setVoiceMode((v) => (v === 'off' ? 'ptt' : v === 'ptt' ? 'always' : 'off'));
  }

  const orbState: OrbState =
    speaking ? 'speaking'
    : listening ? 'listening'
    : streaming ? 'thinking'
    : 'idle';

  return (
    <main style={styles.root}>
      <div style={styles.topbar}>
        <button
          aria-label="voice mode"
          title={voiceMode}
          style={{ ...styles.iconBtn, color: MODE_COLOR[voiceMode] }}
          onClick={cycleMode}
          disabled={!voiceSupported}
        >
          ●
        </button>
        <button
          aria-label="reset"
          title="reset"
          style={styles.iconBtn}
          onClick={() => { cancelSpeak(); stopListening(); setMessages([]); }}
          disabled={streaming || messages.length === 0}
        >
          ⟲
        </button>
      </div>

      <div style={styles.orbSection}>
        <div style={styles.orb}>
          <PersonaOrb state={orbState} pulse={pulse} />
        </div>
      </div>

      <div style={styles.thread} ref={scrollRef}>
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              ...styles.row,
              ...(m.role === 'user' ? styles.rowUser : styles.rowAssistant),
            }}
          >
            <div
              style={{
                ...styles.msg,
                ...(m.role === 'user' ? styles.msgUser : styles.msgAssistant),
              }}
            >
              {m.content || (streaming && i === messages.length - 1 ? '…' : '')}
            </div>
          </div>
        ))}
      </div>

      <div style={styles.composer}>
        <textarea
          style={styles.textarea}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKey}
          rows={1}
          disabled={streaming}
        />
        {voiceMode === 'ptt' ? (
          <button
            aria-label="push to talk"
            style={{
              ...styles.send,
              background: listening ? '#d04747' : 'transparent',
              color: listening ? '#fff' : '#9aa0ac',
              borderColor: listening ? '#d04747' : '#262a33',
            }}
            onMouseDown={(e) => { e.preventDefault(); startListening(); }}
            onMouseUp={stopListening}
            onMouseLeave={() => { if (listening) stopListening(); }}
            onTouchStart={(e) => { e.preventDefault(); startListening(); }}
            onTouchEnd={(e) => { e.preventDefault(); stopListening(); }}
            disabled={streaming || speaking}
          >
            ●
          </button>
        ) : (
          <button
            aria-label="send"
            style={styles.send}
            onClick={() => { const t = input.trim(); if (t) sendMessage(t); }}
            disabled={streaming || !input.trim()}
          >
            →
          </button>
        )}
      </div>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    height: '100dvh',
    display: 'grid',
    gridTemplateRows: '1fr auto auto',
    maxWidth: 760,
    margin: '0 auto',
    padding: '0 20px',
    position: 'relative',
  },
  topbar: {
    position: 'absolute',
    top: 14,
    right: 18,
    display: 'flex',
    gap: 4,
    zIndex: 10,
  },
  iconBtn: {
    width: 28,
    height: 28,
    display: 'grid',
    placeItems: 'center',
    background: 'transparent',
    border: 'none',
    color: '#3a3e48',
    cursor: 'pointer',
    fontSize: 12,
    borderRadius: 6,
  },
  orbSection: {
    display: 'grid',
    placeItems: 'center',
    width: '100%',
    overflow: 'hidden',
  },
  orb: {
    width: 'min(78vw, 520px)',
    height: 'min(58vh, 520px)',
  },
  thread: {
    maxHeight: 'min(22vh, 200px)',
    overflowY: 'auto',
    padding: '8px 4px',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    fontSize: 13,
    lineHeight: 1.6,
    letterSpacing: 0.1,
  },
  row: {
    display: 'flex',
    width: '100%',
  },
  rowUser: { justifyContent: 'flex-end' },
  rowAssistant: { justifyContent: 'flex-start' },
  msg: {
    maxWidth: '82%',
    padding: '2px 0',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  msgUser: { color: '#8a8e98', textAlign: 'right' as const },
  msgAssistant: { color: '#c96442' },
  composer: {
    display: 'grid',
    gridTemplateColumns: '1fr auto',
    gap: 8,
    padding: '10px 0 18px',
  },
  textarea: {
    resize: 'none',
    background: 'transparent',
    color: '#d8d8da',
    border: 'none',
    borderBottom: '1px solid #1d2027',
    borderRadius: 0,
    padding: '8px 4px',
    outline: 'none',
    minHeight: 36,
    fontSize: 13,
  },
  send: {
    width: 36,
    height: 36,
    display: 'grid',
    placeItems: 'center',
    background: 'transparent',
    color: '#6a6e78',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 14,
  },
};
