import { openPcmCapture } from './pcmCapture';
import type { PcmCapture } from './pcmCapture';
import type { Callbacks, Language, ProviderSession, SttProvider } from './provider';
import { parseRemoteMessage, remoteModels } from './remoteProvider';

export type LiveModelId = keyof typeof remoteModels;
export type LivePair = readonly [LiveModelId, LiveModelId];
export const liveModels = Object.values(remoteModels);
export const getLiveModel = (id: LiveModelId) => remoteModels[id];
export type LiveSegment = { id: number; text: string; firstMs?: number; finalMs?: number };
export type LiveTrack = { segments: LiveSegment[]; interim: string; firstMs?: number; finalMs?: number };
export type LiveComparison = Partial<Record<LiveModelId, LiveTrack>>;

function startCompare(pair: LivePair, track: MediaStreamTrack, language: Language, cb: Callbacks, context: AudioContext): ProviderSession {
  const shared = new Map<number, { start?: number; end?: number }>();
  const members = pair.map(id => {
    const model = getLiveModel(id);
    const url = new URL(model.basePath + '/stream', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
      ...model, socket: new WebSocket(url), ready: false, done: false, speaking: false,
      processing: false, current: 0, firstBySegment: new Map<number, number>(),
      view: { segments: [], interim: '' } as LiveTrack,
    };
  });

  let ignored = 0;
  let disposed = false;
  let stopping = false;
  let capture: PcmCapture | undefined;
  let deadline = window.setTimeout(() => finish('Live A/B could not start both models.'), 15000);

  function publish() {
    cb.comparison?.(Object.fromEntries(members.map(member => [member.id, { ...member.view }])));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(deadline);
    capture?.dispose();
    for (const { socket } of members) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      if (socket.readyState < WebSocket.CLOSING) socket.close();
    }
  }

  function finish(error?: string) {
    if (disposed) return;
    dispose();
    cb.end(error);
  }

  async function connectAudio() {
    try {
      capture = await openPcmCapture(track, context, () => disposed || stopping, frame => {
        if (disposed) return;
        if (members.some(({ socket }) => socket.readyState !== WebSocket.OPEN || socket.bufferedAmount >= 64_000)) {
          finish('One model could not keep up. Both audio streams stopped.');
          return;
        }
        const packet = frame === 'stopped' ? JSON.stringify({ type: 'stop' }) : frame;
        for (const { socket } of members) socket.send(packet);
      });
      if (!capture) return;
      if (disposed || stopping) { capture.dispose(); return; }
      window.clearTimeout(deadline);
      cb.connection('Connected');
      cb.phase('Listening');
    } catch (error) {
      finish(error instanceof Error ? error.message : 'Could not connect the shared microphone.');
    }
  }

  for (const member of members) {
    const { socket } = member;
    socket.onopen = () => socket.send(JSON.stringify({ language }));
    socket.onerror = () => finish(member.label + ' could not connect.');
    socket.onclose = () => { if (!member.done) finish(member.label + ' disconnected.'); };
    socket.onmessage = ({ data }: MessageEvent<unknown>) => {
      const message = parseRemoteMessage(data);
      if (!message) { finish(member.label + ' sent an invalid response. Both streams stopped.'); return; }
      if (message.type === 'error') { finish(member.label + ': ' + (message.message ?? 'Inference failed.')); return; }
      if (message.type === 'done') {
        member.done = true;
        if (members.every(item => item.done)) finish();
        return;
      }
      if (message.type === 'ready') {
        const wasReady = members.every(item => item.ready);
        member.ready = true;
        if (!wasReady && members.every(item => item.ready)) void connectAudio();
        return;
      }

      const id = message.segment;
      if (id === undefined || id <= ignored) return;
      const now = performance.now();
      const mark = shared.get(id) ?? {};
      shared.set(id, mark);
      if (message.type === 'speech_start') {
        mark.start ??= now;
        member.current = id;
        member.speaking = true;
        member.processing = false;
      } else if (message.type === 'speech_end') {
        mark.end ??= now;
        if (id === member.current) {
          member.speaking = false;
          member.processing = true;
        }
      } else {
        if (message.text && !member.firstBySegment.has(id) && mark.start !== undefined) {
          const elapsed = now - mark.start;
          member.firstBySegment.set(id, elapsed);
          member.view.firstMs = elapsed;
        }
        if (message.type === 'interim' && id === member.current && message.text) member.view.interim = message.text;
        if (message.type === 'final') {
          const finalMs = message.text && mark.end !== undefined ? now - mark.end : undefined;
          member.view.finalMs = finalMs;
          member.view.segments = [...member.view.segments, {
            id, text: message.text ?? '', firstMs: member.firstBySegment.get(id), finalMs,
          }];
          member.firstBySegment.delete(id);
          if (id === member.current) {
            member.view.interim = '';
            member.processing = false;
          }
          if (members.every(item => (item.view.segments.at(-1)?.id ?? 0) >= id)) shared.delete(id);
        }
        publish();
      }
      if (!stopping) cb.phase(members.some(item => item.speaking) ? 'Speaking'
        : members.some(item => item.processing) ? 'Processing' : 'Listening');
    };
  }

  return {
    stop() {
      if (disposed || stopping) return;
      if (!capture) { finish(); return; }
      stopping = true;
      capture.stop();
      deadline = window.setTimeout(() => finish('Live A/B timed out waiting for final captions.'), 15000);
    },
    clear() {
      ignored = Math.max(ignored, ...members.map(member => member.current));
      shared.clear();
      for (const member of members) {
        member.view = { segments: [], interim: '' };
        member.firstBySegment.clear();
        member.speaking = member.processing = false;
      }
      publish();
    },
    dispose,
  };
}

export function comparisonProvider(pair: LivePair): SttProvider {
  if (pair[0] === pair[1]) throw new Error('Live A/B needs two different models.');
  return {
    id: 'live-ab', label: 'Live A/B', audioSampleRate: 16000,
    available: () => 'WebSocket' in window && 'AudioWorkletNode' in window,
    start: (track, language, cb, context) => startCompare(pair, track, language, cb, context),
  };
}
