import { useEffect, useRef, useState } from 'react';
import type { Caption, Connection, Language, Phase, ProviderSession, Runtime, SttProvider, Timing } from './provider';
import type { LiveComparison, LivePair } from './liveCompare';
import { startMockComparison } from './mockCompare';

const emptyTiming: Timing = { first: null, final: null, average: null };

function micError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Microphone access was denied. Allow it in the browser’s site settings and try again.';
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return 'No matching microphone was found. Connect one or choose Default microphone.';
    if (error.name === 'NotReadableError') return 'The microphone is unavailable. Check whether another app is using it.';
  }
  return error instanceof Error ? error.message : 'The microphone could not be opened.';
}

export function useLab(mock = false) {
  const [connection, setConnection] = useState<Connection>('Disconnected');
  const [phase, setPhase] = useState<Phase>('Idle');
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [interim, setInterim] = useState('');
  const [timing, setTiming] = useState<Timing>(emptyTiming);
  const [comparison, setComparison] = useState<LiveComparison>({});
  const [elapsed, setElapsed] = useState(0);
  const [elapsedAll, setElapsedAll] = useState(0);
  const [error, setError] = useState('');
  const [analyser, setAnalyser] = useState<AnalyserNode>();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const resources = useRef<{ stream?: MediaStream; context?: AudioContext; session?: ProviderSession }>({});
  const clock = useRef<number | undefined>(undefined);
  const allClock = useRef(0);
  const generation = useRef(0);
  const stopping = useRef(false);
  const active = connection !== 'Disconnected';

  function disposeCapture() {
    const { session, stream, context } = resources.current;
    resources.current = {};
    session?.dispose();
    stream?.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  function freezeClock() {
    if (clock.current !== undefined) {
      const duration = performance.now() - clock.current;
      setElapsed(duration);
      allClock.current += duration;
      setElapsedAll(allClock.current);
    }
    clock.current = undefined;
  }

  function finish(message = '') {
    generation.current++;
    stopping.current = false;
    freezeClock();
    disposeCapture();
    setConnection('Disconnected');
    setPhase('Idle');
    setAnalyser(undefined);
    setError(message);
  }

  async function start(provider: SttProvider, language: Language, deviceId: string, runtime?: Runtime) {
    if (connection !== 'Disconnected' || resources.current.context || !provider.start) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone access requires HTTPS or localhost.');
      return;
    }
    const id = ++generation.current;
    setError('');
    setConnection('Connecting');
    setInterim('');
    setTiming(emptyTiming);
    if (provider.id === 'live-ab') setComparison({});
    setElapsed(0);
    try {
      const context = new AudioContext(provider.audioSampleRate ? { sampleRate: provider.audioSampleRate } : undefined);
      resources.current.context = context;
      void context.resume().catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
      if (generation.current !== id) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      resources.current.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('No microphone audio track is available.');
      track.addEventListener('ended', () => {
        if (generation.current === id) finish('The microphone was disconnected. Reconnect it and try again.');
      }, { once: true });
      const signal = context.createAnalyser();
      signal.fftSize = 2048;
      context.createMediaStreamSource(stream).connect(signal);
      setAnalyser(signal);
      clock.current = performance.now();
      resources.current.session = provider.start(track, language, {
        connection: value => { if (generation.current === id) setConnection(value); },
        phase: value => { if (generation.current === id && !stopping.current) setPhase(value); },
        timing: value => { if (generation.current === id) setTiming(value); },
        comparison: value => { if (generation.current === id) setComparison(value); },
        end: message => { if (generation.current === id) finish(message); },
        transcript(final, draft) {
          if (generation.current !== id) return;
          if (final.length) {
            const at = Date.now();
            setCaptions(previous => [...previous, ...final.map(result => ({ ...result, at, language, provider: provider.id, runtime }))]);
          }
          setInterim(draft);
        },
      }, context);
      void navigator.mediaDevices.enumerateDevices()
        .then(list => { if (generation.current === id) setDevices(list.filter(d => d.kind === 'audioinput')); })
        .catch(() => {});
    } catch (problem) {
      if (generation.current === id) finish(micError(problem));
    }
  }

  function startDemo(pair: LivePair) {
    if (active || resources.current.session) return;
    setComparison({});
    setElapsed(0);
    setError('');
    setConnection('Connected');
    setPhase('Processing');
    clock.current = performance.now();
    resources.current.session = startMockComparison(pair, setComparison, finish);
  }

  function stop() {
    if (stopping.current) return;
    const session = resources.current.session;
    if (!session) { finish(); return; }
    stopping.current = true;
    setPhase('Stopping');
    freezeClock();
    setAnalyser(undefined);
    try {
      session.stop();
    } catch (error) {
      finish(micError(error));
    } finally {
      const stream = resources.current.stream;
      resources.current.stream = undefined;
      stream?.getTracks().forEach(track => track.stop());
    }
  }

  function clear() {
    setCaptions([]);
    setInterim('');
    if (clock.current !== undefined) clock.current = performance.now();
    allClock.current = 0;
    setElapsed(0);
    setElapsedAll(0);
    resources.current.session?.clear();
    setTiming(emptyTiming);
  }

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (mock || !media) return;
    let live = true;
    const refresh = () => void media.enumerateDevices()
      .then(list => { if (live) setDevices(list.filter(x => x.kind === 'audioinput')); }).catch(() => {});
    refresh();
    media.addEventListener('devicechange', refresh);
    return () => { live = false; media.removeEventListener('devicechange', refresh); };
  }, [mock]);

  useEffect(() => {
    const release = () => { generation.current++; stopping.current = false; disposeCapture(); };
    const leaving = (event: PageTransitionEvent) => { if (event.persisted) finish(); else release(); };
    window.addEventListener('pagehide', leaving);
    return () => { window.removeEventListener('pagehide', leaving); release(); };
  }, []);

  useEffect(() => {
    if (!active) return;
    const interval = window.setInterval(() => {
      if (clock.current === undefined) return;
      const ms = performance.now() - clock.current;
      setElapsed(ms);
      setElapsedAll(allClock.current + ms);
    }, 200);
    return () => window.clearInterval(interval);
  }, [active]);

  return { active, connection, phase, captions, interim, timing, comparison, elapsed, elapsedAll, error, analyser,
    devices, start, startDemo, stop, clear, clearComparison: () => setComparison({}) };
}
