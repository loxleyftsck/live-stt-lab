import type { Callbacks, Language, ProviderSession, SttProvider } from './provider';
import { openPcmCapture } from './pcmCapture';
import type { PcmCapture } from './pcmCapture';

export type Message = {
  type: 'ready' | 'speech_start' | 'speech_end' | 'interim' | 'final' | 'done' | 'error';
  segment?: number;
  text?: string;
  language?: string;
  message?: string;
};

export function parseRemoteMessage(data: unknown): Message | undefined {
  if (typeof data !== 'string') return;
  try {
    const message = JSON.parse(data) as Message | null;
    if (!message) return;
    if (message.type === 'ready' || message.type === 'done') return message;
    if (message.type === 'error' && (message.message === undefined || typeof message.message === 'string')) return message;
    if (message.type === 'speech_start' || message.type === 'speech_end' || message.type === 'interim' || message.type === 'final') {
      if (!Number.isSafeInteger(message.segment) || (message.segment ?? 0) < 1) return;
      if (message.text !== undefined && typeof message.text !== 'string') return;
      if (message.language !== undefined && typeof message.language !== 'string') return;
      return message;
    }
  } catch { /* A malformed response is handled by the connection owner. */ }
}

function startRemote(track: MediaStreamTrack, language: Language, cb: Callbacks, context: AudioContext,
  endpoint: string, name: string): ProviderSession {
  const url = new URL(endpoint + '/stream', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  let capture: PcmCapture | undefined;
  let deadline = window.setTimeout(() => finish(name + ' is still starting. Check the local server.'), 15000);
  let disposed = false;
  let stopping = false;
  let ready = false;
  let segment = 0;
  let draft: { id: number; text: string } | undefined;
  let ignoreThrough = 0;
  let speaking = false;
  let first: number | null = null;
  let final: number | null = null;
  let total = 0;
  let count = 0;
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();

  function timing() {
    cb.timing({ first, final, average: count ? total / count : null });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(deadline);
    capture?.dispose();
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    if (socket.readyState < WebSocket.CLOSING) socket.close();
  }

  function finish(message?: string) {
    if (disposed) return;
    dispose();
    cb.end(message);
  }

  async function connectAudio() {
    try {
      capture = await openPcmCapture(track, context, () => disposed || stopping, data => {
        if (disposed || socket.readyState !== WebSocket.OPEN) return;
        if (data === 'stopped') socket.send(JSON.stringify({ type: 'stop' }));
        else if (socket.bufferedAmount < 64_000) socket.send(data);
        else finish(name + ' could not keep up with the audio stream. Start a new session.');
      });
      if (!capture) return;
      if (disposed || stopping) { capture.dispose(); return; }
      window.clearTimeout(deadline);
      cb.connection('Connected');
      cb.phase('Listening');
    } catch (error) {
      finish(error instanceof Error ? error.message : 'Could not start streaming audio to ' + name + '.');
    }
  }

  socket.onopen = () => socket.send(JSON.stringify({ language }));
  socket.onerror = () => finish('Could not connect to ' + name + '. Check the lab server, then start the mic again.');
  socket.onclose = () => finish(name + ' disconnected. Check the lab server, then start the mic again.');
  socket.onmessage = ({ data }: MessageEvent<unknown>) => {
    const message = parseRemoteMessage(data);
    if (!message) { finish(name + ' sent an invalid response. Start a new session.'); return; }
    if (message.type === 'ready') {
      if (!ready) { ready = true; void connectAudio(); }
      return;
    }
    if (message.type === 'done') { finish(); return; }
    if (message.type === 'error') { finish(message.message ?? name + ' inference failed.'); return; }
    const id = message.segment;
    if (id === undefined || id <= ignoreThrough) return;
    const now = performance.now();

    if (message.type === 'speech_start') {
      segment = id;
      starts.set(id, now);
      speaking = true;
      if (!stopping) cb.phase('Speaking');
    } else if (message.type === 'speech_end') {
      ends.set(id, now);
      if (id === segment) {
        speaking = false;
        if (!stopping) cb.phase('Processing');
      }
    } else {
      const start = starts.get(id);
      if (message.text && start !== undefined) {
        first ??= now - start;
        total += now - start;
        count++;
        starts.delete(id);
        timing();
      }
      if (message.type === 'interim' && id === segment && message.text) {
        draft = { id, text: message.text };
        cb.transcript([], message.text);
      }
      if (message.type === 'final') {
        const end = ends.get(id);
        final = message.text && end !== undefined ? now - end : null;
        timing();
        ends.delete(id);
        starts.delete(id);
        if (draft?.id === id) draft = undefined;
        cb.transcript(message.text ? [{
          text: message.text, finalizationMs: final ?? undefined, detectedLanguage: message.language,
        }] : [], draft?.text ?? '');
        if (!stopping && id === segment) cb.phase(speaking ? 'Speaking' : 'Listening');
      }
    }
  };

  return {
    clear() {
      ignoreThrough = segment;
      draft = undefined;
      starts.clear();
      ends.clear();
      speaking = false;
      first = final = null;
      total = count = 0;
      if (!stopping) cb.phase('Listening');
      timing();
    },
    stop() {
      if (disposed || stopping) return;
      if (!capture || socket.readyState !== WebSocket.OPEN) { finish(); return; }
      stopping = true;
      capture.stop();
      deadline = window.setTimeout(() => finish(name + ' did not finish this segment before the timeout.'), 15000);
    },
    dispose,
  };
}

function remoteProvider(id: string, label: string, endpoint: string): SttProvider {
  return {
    id, label, healthPath: endpoint + '/health', audioSampleRate: 16000,
    available: () => 'WebSocket' in window && 'AudioWorkletNode' in window,
    start: (track, language, cb, context) => startRemote(track, language, cb, context, endpoint, label),
  };
}

export const remoteModels = {
  'adapter-a': { id: 'adapter-a', label: 'STT Adapter A', basePath: '/api/adapter-a' },
  'adapter-b': { id: 'adapter-b', label: 'STT Adapter B', basePath: '/api/adapter-b' },
} as const;

export const remoteProviders = Object.values(remoteModels).map(
  ({ id, label, basePath }) => remoteProvider(id, label, basePath),
);
