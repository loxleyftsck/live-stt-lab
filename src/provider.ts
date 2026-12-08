import { remoteProviders } from './remoteProvider';
import type { LiveComparison } from './liveCompare';

export type Language = 'id-ID' | 'en-US' | 'auto';
export type Connection = 'Disconnected' | 'Connecting' | 'Connected' | 'Reconnecting';
export type Phase = 'Idle' | 'Listening' | 'Speaking' | 'Processing' | 'Stopping';
export type CaptionResult = { text: string; confidence?: number; finalizationMs?: number; detectedLanguage?: string };
export type Runtime = { device: 'GPU' | 'CPU'; host?: string; precision?: string; languages?: Language[] };
export type Caption = CaptionResult & { at: number; language: Language; provider: string; runtime?: Runtime };
export type Timing = { first: number | null; final: number | null; average: number | null };

export interface Callbacks {
  connection: (value: Connection) => void;
  phase: (value: Phase) => void;
  transcript: (final: CaptionResult[], interim: string) => void;
  timing: (value: Timing) => void;
  comparison?: (value: LiveComparison) => void;
  end: (error?: string) => void;
}

export interface ProviderSession {
  stop(): void;
  clear(): void;
  dispose(): void;
}

export interface SttProvider {
  id: string;
  label: string;
  available(): boolean;
  healthPath?: string;
  audioSampleRate?: number;
  start?(audio: MediaStreamTrack, language: Language, callbacks: Callbacks, context: AudioContext): ProviderSession;
}

interface Recognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((event: Event & { error: string }) => void) | null;
  onresult: ((event: Event & { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string; confidence?: number } }> }) => void) | null;
}

function nativeRecognition() {
  const browser = window as Window & {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

const errors: Record<string, string> = {
  'not-allowed': 'Microphone or speech recognition permission was denied. Allow access in your browser and try again.',
  'service-not-allowed': 'The browser blocked its speech recognition service. Try a supported Chrome browser.',
  'audio-capture': 'The recognizer could not access the microphone. Check your input device and try again.',
  'language-not-supported': 'The browser speech service does not support this language.',
  network: 'The browser speech service could not connect. Check your internet connection and try again.',
};

function startBrowser(track: MediaStreamTrack, language: Language, cb: Callbacks): ProviderSession {
  const Native = nativeRecognition();
  if (!Native) throw new Error('Web Speech recognition is unavailable in this browser.');
  let recognition: Recognition | undefined;
  let reconnectTimer: number | undefined;
  let deadline: number | undefined;
  let running = true;
  let closed = false;
  let networkFailures = 0;
  let endedWithoutResults = 0;
  let first: number | null = null;
  let latestFinal: number | null = null;
  let total = 0;
  let measured = 0;
  let speechStart: number | null = null;
  let speechEnd: number | null = null;
  let countedFirst = false;

  function timing() {
    cb.timing({ first, final: latestFinal, average: measured ? total / measured : null });
  }

  function dispose() {
    closed = true;
    running = false;
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(deadline);
    const current = recognition;
    recognition = undefined;
    if (current) {
      current.onend = current.onerror = current.onresult = current.onstart = null;
      current.onspeechstart = current.onspeechend = null;
      try { current.abort(); } catch { /* The browser already ended the request. */ }
    }
  }

  function finish(error?: string) {
    if (closed) return;
    dispose();
    cb.end(error);
  }

  let advanceClear = () => {};
  function connect() {
    if (!running || closed) return;
    const active = new Native!();
    recognition = active;
    active.continuous = true;
    active.interimResults = true;
    active.lang = language;
    let error: string | undefined;
    let sawResult = false;
    let silenceTimeout = false;
    let finalDuringSpeech = false;
    let highest = 0;
    let ignoreBefore = 0;
    const finals = new Set<number>();
    speechStart = null;
    speechEnd = null;
    countedFirst = false;
    advanceClear = () => { ignoreBefore = highest; };

    deadline = window.setTimeout(() => finish('The speech service did not start. Try again in Chrome.'), 12000);
    active.onstart = () => {
      if (recognition !== active || !running) return;
      window.clearTimeout(deadline);
      cb.connection('Connected');
      cb.phase('Listening');
    };
    active.onspeechstart = () => {
      if (recognition !== active || !running) return;
      speechStart = performance.now();
      speechEnd = null;
      countedFirst = false;
      finalDuringSpeech = false;
      cb.phase('Speaking');
    };
    active.onspeechend = () => {
      if (recognition !== active) return;
      speechEnd = speechStart === null ? null : performance.now();
      if (running) cb.phase(finalDuringSpeech ? 'Listening' : 'Processing');
    };
    active.onresult = ({ results, resultIndex }) => {
      if (recognition !== active) return;
      const now = performance.now();
      highest = results.length;
      ignoreBefore = Math.min(ignoreBefore, highest);
      const final: CaptionResult[] = [];
      const interim: string[] = [];
      for (let i = ignoreBefore; i < results.length; i++) {
        const result = results[i];
        const value = result[0].transcript.trim();
        if (!value) continue;
        if (!result.isFinal) interim.push(value);
        else if (i >= resultIndex && !finals.has(i)) {
          finals.add(i);
          const confidence = result[0].confidence;
          final.push(typeof confidence === 'number' && confidence >= 0 && confidence <= 1
            ? { text: value, confidence } : { text: value });
        }
      }
      if (final.length || interim.length) {
        sawResult = true;
        networkFailures = 0;
        if (!countedFirst && speechStart !== null) {
          const latency = now - speechStart;
          first ??= latency;
          total += latency;
          measured++;
          countedFirst = true;
          timing();
        }
      }
      if (final.length) {
        finalDuringSpeech = speechStart !== null && speechEnd === null;
        latestFinal = speechEnd === null ? null : now - speechEnd;
        if (latestFinal !== null && final.length === 1) final[0].finalizationMs = latestFinal;
        speechStart = speechEnd = null;
        timing();
        if (running) cb.phase(interim.length || finalDuringSpeech ? 'Speaking' : 'Listening');
      }
      cb.transcript(final, interim.join(' '));
    };
    active.onerror = (event) => {
      if (recognition !== active) return;
      if (!running && event.error === 'aborted') return;
      if (event.error === 'no-speech') { silenceTimeout = true; return; }
      error = event.error;
      if (error !== 'network') finish(errors[error] ?? 'Speech recognition ended unexpectedly. Try again.');
    };
    active.onend = () => {
      if (recognition !== active) return;
      window.clearTimeout(deadline);
      recognition = undefined;
      if (!running) return finish();
      if (error === 'network' && ++networkFailures > 3) return finish(errors.network);
      endedWithoutResults = sawResult || silenceTimeout || error === 'network' ? 0 : endedWithoutResults + 1;
      if (endedWithoutResults > 3) return finish('The speech service kept disconnecting. Try again in Chrome.');
      cb.connection('Reconnecting');
      cb.phase('Listening');
      reconnectTimer = window.setTimeout(connect, error === 'network' ? 500 * 2 ** (networkFailures - 1) : 250);
    };
    try { active.start(track); }
    catch { finish('The browser could not start microphone recognition. Try a current version of Chrome.'); }
  }

  // Defer native callbacks until the caller has stored the session handle.
  reconnectTimer = window.setTimeout(connect, 0);
  return {
    stop() {
      if (!running || closed) return;
      running = false;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(deadline);
      if (!recognition) return finish();
      deadline = window.setTimeout(() => finish(), 3500);
      try { recognition.stop(); } catch { finish(); }
    },
    clear() {
      advanceClear();
      first = latestFinal = speechStart = speechEnd = null;
      total = measured = 0;
      countedFirst = false;
      timing();
    },
    dispose,
  };
}

export const providers: SttProvider[] = [
  { id: 'browser', label: 'Browser Web Speech', available: () => Boolean(nativeRecognition()), start: startBrowser },
  ...remoteProviders,
];
