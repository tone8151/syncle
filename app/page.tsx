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
  const jaVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ja'));
  console.log('[voices] Japanese voices:', jaVoices.map((v) => `${v.name} (${v.lang}, local:${v.localService})`));
  const preferred = ['Kyoko', 'Google 日本語'];
  for (const name of preferred) {
    const match = jaVoices.find((v) => v.name.includes(name));
    if (match) {
      console.log('[voices] selected:', match.name);
      return match;
    }
  }
  const fallback = jaVoices[0] ?? null;
  console.log('[voices] selected (fallback):', fallback?.name);
  return fallback;
}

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
  const startListeningRef = useRef<() => void>(() => {});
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

  const ctorRef = useRef<(new () => SR) | null>(null);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    recognitionRef.current = null;
    try { rec.abort(); } catch {}
    listeningRef.current = false;
    setListening(false);
  }, []);

  const startListening = useCallback(() => {
    const Ctor = ctorRef.current;
    if (!Ctor) return;
    console.log('[startListening] guards:', { listening: listeningRef.current, speaking: speakingRef.current, streaming: streamingRef.current });
    if (listeningRef.current || speakingRef.current || streamingRef.current) return;
    console.log('[startListening] creating new instance');
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch {}
      recognitionRef.current = null;
    }
    const rec = new Ctor();
    rec.lang = 'ja-JP';
    rec.continuous = voiceModeRef.current === 'always';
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
      console.log('[SpeechRecognition] onend');
      listeningRef.current = false;
      setListening(false);
      recognitionRef.current = null;
      if (voiceModeRef.current === 'always' && !streamingRef.current && !speakingRef.current) {
        setTimeout(() => {
          if (voiceModeRef.current !== 'always' || listeningRef.current || streamingRef.current || speakingRef.current) return;
          startListeningRef.current();
        }, 800);
      }
    };
    rec.onerror = (e) => {
      const err = e as { error?: string };
      console.warn('[SpeechRecognition error]', err.error);
      if (err.error === 'no-speech' || err.error === 'aborted') return;
      listeningRef.current = false;
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = rec;
    try {
      rec.start();
      listeningRef.current = true;
      setListening(true);
    } catch (err) {
      console.warn('[SpeechRecognition] start failed', err);
    }
  }, []);

  const speak = useCallback((text: string, onDone?: () => void) => {
    const trimmed = text.trim();
    if (!trimmed) { onDone?.(); return; }
    const utt = new SpeechSynthesisUtterance(trimmed);
    utt.lang = 'ja-JP';
    if (voiceRef.current) utt.voice = voiceRef.current;
    utt.rate = 2.0;
    console.log('[speak] voice:', utt.voice?.name, 'rate:', utt.rate);
    utt.onstart = () => { console.log('[speak] onstart'); speakingRef.current = true; setSpeaking(true); };
    utt.onend = () => { console.log('[speak] onend, has onDone:', !!onDone); speakingRef.current = false; setSpeaking(false); onDone?.(); };
    utt.onerror = () => { console.log('[speak] onerror'); speakingRef.current = false; setSpeaking(false); onDone?.(); };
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
    streamingRef.current = true;
    setStreaming(true);

    const voiceOn = voiceModeRef.current !== 'off';
    let buffer = '';
    let spokenUpTo = 0;

    const afterAllSpoken = () => {
      if (voiceModeRef.current === 'always') {
        const waitForSpeechEnd = () => {
          if (window.speechSynthesis.speaking) {
            setTimeout(waitForSpeechEnd, 200);
          } else {
            startListening();
          }
        };
        waitForSpeechEnd();
      }
    };

    const flushSentences = (final: boolean) => {
      if (!voiceOn) return;
      const pending = buffer.slice(spokenUpTo);
      if (final) {
        if (pending) {
          speak(pending, afterAllSpoken);
          spokenUpTo = buffer.length;
        } else {
          afterAllSpoken();
        }
        return;
      }
      if (!pending) return;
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
      }
      if (voiceOn && buffer.trim()) {
        speak(buffer, afterAllSpoken);
      } else if (voiceOn) {
        afterAllSpoken();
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
      streamingRef.current = false;
      setStreaming(false);
    }
  }, [cancelSpeak, stopListening, speak, startListening]);

  useEffect(() => { sendRef.current = sendMessage; }, [sendMessage]);
  useEffect(() => { startListeningRef.current = startListening; }, [startListening]);

  useEffect(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) { setVoiceSupported(false); return; }
    ctorRef.current = Ctor;

    const loadVoices = () => { voiceRef.current = pickJaVoice(); };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;

    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      if (recognitionRef.current) { try { recognitionRef.current.abort(); } catch {} }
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

  const MODE_LABEL: Record<VoiceMode, string> = {
    off: 'テキスト',
    ptt: '長押しで話す',
    always: '音声対話',
  };

  const statusText =
    speaking ? '話しています…'
    : listening ? '聞いています…'
    : streaming ? '考えています…'
    : voiceMode === 'always' ? '話しかけてください'
    : '';

  return (
    <main style={styles.root}>
      <div style={styles.topbar}>
        <button
          style={{
            ...styles.modeBtn,
            background: voiceMode !== 'off' ? 'rgba(201,100,66,0.12)' : 'rgba(255,255,255,0.06)',
            color: voiceMode !== 'off' ? '#c96442' : '#8a8e98',
            borderColor: voiceMode !== 'off' ? 'rgba(201,100,66,0.3)' : 'rgba(0,0,0,0.08)',
          }}
          onClick={cycleMode}
          disabled={!voiceSupported}
        >
          {voiceMode !== 'off' ? '🎤 ' : ''}{MODE_LABEL[voiceMode]}
        </button>
        <button
          aria-label="reset"
          title="リセット"
          style={styles.iconBtn}
          onClick={() => { cancelSpeak(); stopListening(); setMessages([]); }}
          disabled={streaming || messages.length === 0}
        >
          ⟲
        </button>
      </div>

      <div style={styles.mainArea}>
        <div
          style={styles.orbSection}
          onClick={() => {
            if (voiceMode === 'off' && voiceSupported) {
              cancelSpeak();
              voiceModeRef.current = 'always';
              setVoiceMode('always');
              startListening();
            }
          }}
        >
          <div style={styles.orb}>
            <PersonaOrb state={orbState} pulse={pulse} />
          </div>
          {statusText && (
            <div style={styles.statusText}>{statusText}</div>
          )}
          {voiceMode === 'off' && messages.length === 0 && voiceSupported && (
            <div style={styles.hintText}>タップして音声対話を開始</div>
          )}
        </div>

        <div style={styles.rightPanel}>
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
              placeholder="テキストで入力..."
            />
            {voiceMode === 'ptt' ? (
              <button
                aria-label="長押しで話す"
                style={{
                  ...styles.micBtn,
                  background: listening ? '#c96442' : 'rgba(201,100,66,0.08)',
                  color: listening ? '#fff' : '#c96442',
                  borderColor: listening ? '#c96442' : 'rgba(201,100,66,0.25)',
                }}
                onMouseDown={(e) => { e.preventDefault(); startListening(); }}
                onMouseUp={stopListening}
                onMouseLeave={() => { if (listening) stopListening(); }}
                onTouchStart={(e) => { e.preventDefault(); startListening(); }}
                onTouchEnd={(e) => { e.preventDefault(); stopListening(); }}
                disabled={streaming || speaking}
              >
                🎤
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
        </div>
      </div>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  root: {
    height: '100dvh',
    display: 'flex',
    flexDirection: 'column',
    position: 'relative',
  },
  mainArea: {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 0,
    minHeight: 0,
  },
  topbar: {
    position: 'absolute',
    top: 14,
    right: 18,
    display: 'flex',
    gap: 6,
    zIndex: 10,
    alignItems: 'center',
  },
  modeBtn: {
    padding: '4px 12px',
    fontSize: 12,
    borderRadius: 14,
    border: '1px solid',
    cursor: 'pointer',
    transition: 'all 0.2s',
    whiteSpace: 'nowrap' as const,
  },
  iconBtn: {
    width: 28,
    height: 28,
    display: 'grid',
    placeItems: 'center',
    background: 'transparent',
    border: 'none',
    color: '#8a8e98',
    cursor: 'pointer',
    fontSize: 14,
    borderRadius: 6,
  },
  orbSection: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    cursor: 'pointer',
    padding: 20,
  },
  orb: {
    width: 'min(40vw, 480px)',
    height: 'min(70vh, 480px)',
  },
  rightPanel: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    padding: '60px 24px 20px 0',
  },
  statusText: {
    fontSize: 13,
    color: '#c96442',
    marginTop: -8,
    letterSpacing: 0.5,
    opacity: 0.8,
  },
  hintText: {
    fontSize: 13,
    color: '#aab0bc',
    marginTop: 4,
    letterSpacing: 0.3,
  },
  thread: {
    flex: 1,
    overflowY: 'auto',
    padding: '8px 4px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    fontSize: 14,
    lineHeight: 1.7,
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
    color: '#1a1d25',
    border: 'none',
    borderBottom: '1px solid #ddd',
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
  micBtn: {
    width: 40,
    height: 40,
    display: 'grid',
    placeItems: 'center',
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: 20,
    cursor: 'pointer',
    fontSize: 16,
    transition: 'all 0.15s',
  },
};
