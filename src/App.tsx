import { useEffect, useRef, useState } from 'react';
import { Activity, AudioLines, ChevronDown, CircleAlert, Clock3, Copy, Download, Gauge, Mic, Play,
  Moon, Settings2, Square, Sun, Timer, Trash2, Type, X, Zap } from 'lucide-react';
import { providers } from './provider';
import type { Language, Runtime } from './provider';
import { useLab } from './useLab';
import { Waveform } from './Waveform';
import { Benchmark } from './Benchmark';
import { CaptionLog } from './CaptionLog';
import { Comparison } from './Comparison';
import { LiveComparisonPanel } from './LiveComparisonPanel';
import { comparisonProvider, getLiveModel, liveModels } from './liveCompare';
import type { LiveModelId, LivePair } from './liveCompare';
import type { evaluateTranscript } from './accuracy';

const demo = import.meta.env.MODE === 'portfolio' || new URLSearchParams(location.search).get('demo') === '1';
const labels = { 'id-ID': 'Indonesian', 'en-US': 'English', auto: 'Auto detect' } as const;
const manualLanguages: readonly Language[] = ['id-ID', 'en-US'];
const isLanguage = (value: unknown): value is Language => value === 'id-ID' || value === 'en-US' || value === 'auto';
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 60), s % 60].map(v => String(v).padStart(2, '0')).join(':');
};
const latency = (ms: number | null) => ms === null ? 'N/A' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';
const errorRate = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });
type Quality = NonNullable<ReturnType<typeof evaluateTranscript>>;

export function App() {
  const lab = useLab(demo);
  const [runtimes, setRuntimes] = useState<Record<string, Runtime | undefined>>({});
  const [providerId, setProvider] = useState('browser');
  const [preferredLanguage, setLanguage] = useState<Language>('id-ID');
  const [device, setDevice] = useState('');
  const [settings, setSettings] = useState(() => window.matchMedia('(min-width: 1000px)').matches);
  const [mode, setMode] = useState<'stream' | 'live' | 'saved'>(demo ? 'live' : 'stream');
  const [livePair, setLivePair] = useState<LivePair>(['adapter-a', 'adapter-b']);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try { return localStorage.getItem('live-stt-theme') === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [reference, setReference] = useState('');
  const [evaluation, setEvaluation] = useState<{ reference: string; hypothesis: string; quality: Quality }>();
  const [evaluating, setEvaluating] = useState(false);
  const [evaluationError, setEvaluationError] = useState('');
  const accuracyWorker = useRef<Worker | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const exportMenu = useRef<HTMLDivElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const accuracyPanel = useRef<HTMLDetailsElement>(null);
  const scrollPinned = useRef(true);
  const provider = providers.find(p => p.id === providerId) ?? providers[0];
  const selectedProviders = mode === 'live' ? providers.filter(p => livePair.some(id => id === p.id)) : [provider];
  const supports = (language: Language) => selectedProviders.every(p =>
    (runtimes[p.id]?.languages ?? manualLanguages).includes(language));
  const supportedLanguages = Object.keys(labels).filter(isLanguage).filter(supports);
  const language = supports(preferredLanguage) ? preferredLanguage : supportedLanguages[0] ?? 'id-ID';
  const runtime = runtimes[provider.id];
  const isAvailable = (candidate: typeof provider) => candidate.available() && (!candidate.healthPath || Boolean(runtimes[candidate.id]));
  const available = isAvailable(provider);
  const liveModelReady = (id: LiveModelId) => demo || Boolean(runtimes[id]);
  const livePairReady = livePair[0] !== livePair[1] && livePair.every(liveModelReady);
  const content = lab.captions.length > 0 || Boolean(lab.interim);
  const finalTranscript = lab.captions.map(segment => segment.text).join('\n');
  const quality = !lab.active && (lab.elapsed > 0 || lab.captions.length > 0) &&
    evaluation?.reference === reference && evaluation.hypothesis === finalTranscript
    ? evaluation.quality : undefined;
  const words = lab.captions.reduce((sum, line) => sum + line.text.trim().split(/\s+/u).length, 0);
  const wpm = lab.elapsedAll >= 1000 && words > 0 ? String(Math.round(words * 60_000 / lab.elapsedAll)) : 'N/A';
  const microphoneOffline = !demo && !lab.active && (!(mode === 'live' ? livePairReady : available) || !supportedLanguages.length);
  const status = lab.phase !== 'Idle' ? lab.phase : lab.active ? 'Connecting' : 'Mic off';

  function selectLiveModel(side: 0 | 1, id: LiveModelId) {
    if (lab.active || id === livePair[side] || id === livePair[1 - side] || !liveModelReady(id)) return;
    lab.clearComparison();
    setLivePair(side === 0 ? [id, livePair[1]] : [livePair[0], id]);
  }

  const metrics = [
    { label: 'First transcript', value: latency(lab.timing.first), icon: Zap, title: 'Provider speech start to first received text in the session' },
    { label: 'Finalization', value: latency(lab.timing.final), icon: Timer, title: 'Provider speech end to the latest paired final result' },
    { label: 'Avg. latency', value: latency(lab.timing.average), icon: Activity, title: 'Average speech start to first text across measured utterances' },
    { label: 'Session time', value: clock(lab.elapsed), icon: Clock3, title: 'Elapsed time since audio capture started' },
    { label: 'Words', value: String(words), icon: Type, title: 'Words in final transcript segments' },
    { label: 'Words / min', value: wpm, icon: Gauge, title: 'Final words divided by total capture time for this transcript' },
  ];

  useEffect(() => () => accuracyWorker.current?.terminate(), []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#151513' : '#f6f4ef');
    try { localStorage.setItem('live-stt-theme', theme); } catch { /* The current session still uses the selected theme. */ }
  }, [theme]);

  function scoreTranscript() {
    setEvaluating(true);
    setEvaluationError('');
    setEvaluation(undefined);
    function finish() {
      accuracyWorker.current?.terminate();
      accuracyWorker.current = undefined;
      setEvaluating(false);
    }
    function fail() {
      finish();
      setEvaluationError('Could not score this transcript. Try again.');
    }
    try {
      const worker = new Worker(new URL('./accuracyWorker.ts', import.meta.url), { type: 'module' });
      accuracyWorker.current = worker;
      worker.onmessage = ({ data }: MessageEvent<Quality | null>) => {
        finish();
        if (data) setEvaluation({ reference, hypothesis: finalTranscript, quality: data });
        else setEvaluationError('Enter at least one word in the reference transcript.');
      };
      worker.onerror = fail;
      worker.postMessage({ reference, hypothesis: finalTranscript });
    } catch {
      fail();
    }
  }

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    const refresh = async () => {
      const entries = await Promise.all(providers.map(async ({ id, healthPath }): Promise<[string, Runtime | undefined]> => {
        if (!healthPath) return [id, undefined];
        try {
          const response = await fetch(healthPath, { signal: controller.signal, cache: 'no-store' });
          const status = response.ok ? await response.json() : null;
          return [id, status?.ready === true ? {
            device: status.device === 'cuda' ? 'GPU' : 'CPU',
            host: typeof status.hostname === 'string' ? status.hostname : undefined,
            precision: typeof status.precision === 'string' ? status.precision : undefined,
            languages: Array.isArray(status.languages) ? status.languages.filter(isLanguage) : undefined,
          } : undefined];
        } catch {
          return [id, undefined];
        }
      }));
      if (!controller.signal.aborted) setRuntimes(Object.fromEntries(entries));
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (el && scrollPinned.current) el.scrollTop = el.scrollHeight;
  }, [lab.captions, lab.interim, mode]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!exportOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !exportMenu.current?.contains(event.target)) setExportOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setExportOpen(false); exportButton.current?.focus(); }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [exportOpen]);

  function getText() {
    return [...lab.captions.map(segment => segment.text), ...(lab.interim ? ['[Unconfirmed] ' + lab.interim] : [])].join('\n');
  }

  async function copy() {
    try { await navigator.clipboard.writeText(getText()); setNotice('Transcript copied.'); }
    catch { setNotice('Clipboard is unavailable. You can export the transcript instead.'); }
  }

  function download(format: 'txt' | 'json') {
    const output = format === 'txt' ? getText() : JSON.stringify({
      selectedProvider: provider.id,
      segments: lab.captions.map(segment => ({ ...segment, at: new Date(segment.at).toISOString() })),
      unconfirmed: lab.interim || null,
      metrics: { firstTranscriptMs: lab.timing.first, finalizationMs: lab.timing.final,
        averageLatencyMs: lab.timing.average, sessionMs: Math.round(lab.elapsed), words,
        wordsPerMinute: wpm === 'N/A' ? null : Number(wpm), connection: lab.connection },
      accuracy: quality ? { reference, ...quality } : null,
    }, null, 2);
    const url = URL.createObjectURL(new Blob([output], { type: format === 'txt' ? 'text/plain;charset=utf-8' : 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'live-stt-transcript.' + format;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportOpen(false);
    exportButton.current?.focus();
    setNotice(format.toUpperCase() + ' exported.');
  }

  return (
    <div className={demo ? 'min-h-screen portfolio-demo' : 'min-h-screen'}>
      <header className="topbar">
        <div className="top-inner flex items-center justify-between">
          <a href="#studio" className="brand flex items-center gap-3">
            <span className="brand-mark"><AudioLines size={19} aria-hidden="true" /></span>
            <span>Live STT Lab</span>
          </a>
          <nav className="studio-nav" aria-label="Studio navigation">
            <a href="#studio">Studio</a>
            {!demo && <a href="#accuracy" onClick={() => { if (accuracyPanel.current) accuracyPanel.current.open = true; }}>Accuracy</a>}
            <a href="#benchmark-title">Benchmark</a>
          </nav>
          <div className="header-actions flex items-center">
            {mode === 'live' || demo ? (
              <span className="live-pair-label">{livePair.map(id => getLiveModel(id).label).join(' + ')}</span>
            ) : <div className="select-wrap model-select">
              <select aria-label="STT model" value={provider.id} disabled={lab.active}
                onChange={event => setProvider(event.target.value)}>
                {providers.map(p => <option key={p.id} value={p.id} disabled={p.id !== 'browser' && !isAvailable(p)}>
                  {p.label}{isAvailable(p) ? (p.healthPath ? ' · ' + runtimes[p.id]?.device : '') : ' · Unavailable'}
                </option>)}
              </select>
              <ChevronDown aria-hidden="true" size={14} />
            </div>}
            <button className="icon-button theme-trigger" type="button"
              aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
              {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            {!demo && <button className="icon-button settings-trigger" aria-label={settings ? 'Close settings' : 'Open settings'}
              aria-expanded={settings} aria-controls="settings-panel" onClick={() => setSettings(!settings)}>
              {settings ? <X size={18} /> : <Settings2 size={18} />}
            </button>}
          </div>
        </div>
      </header>

      <main className="workspace" id="studio">
        <div className="intro">
          <div>
            <h1>Live transcription</h1>
            <p>{demo ? 'Portfolio demo · Sample captions and simulated timings. No microphone required.'
              : 'Capture speech, score accuracy, and compare STT models.'}</p>
          </div>
          <span className="connection flex items-center gap-2" data-state={lab.connection} role="status">
            <span className="dot" />{lab.connection}
          </span>
        </div>

        <div className="studio-layout">
          <div className="studio-main">
            {(lab.error || microphoneOffline) && <p className="error-banner flex items-start gap-3" role="alert">
              <CircleAlert size={18} aria-hidden="true" />
                {lab.error || (!supportedLanguages.length ? 'The selected adapters have no supported language in common.'
                  : mode === 'live' ? 'Connect two compatible STT adapters to start Live A/B.'
                  : provider.healthPath ? provider.label + ' is offline. Check the lab server and retry.'
                    : 'This browser has no Web Speech recognizer. Open Live STT Lab in a supported version of Chrome.')}
            </p>}

            <section className="studio" aria-labelledby="transcript-title">
              <div className="studio-header flex items-center justify-between">
                <div className="flex items-center gap-3 transcript-heading">
                  <h2 id="transcript-title">Transcript</h2>
                  <span className="language">{demo ? 'EN + ID sample' : labels[language]}</span>
                </div>
                <div className="transcript-tools flex items-center" hidden={mode !== 'stream'}>
                  <button className="tool-button" onClick={() => void copy()} disabled={!content} aria-label="Copy transcript">
                    <Copy size={16} /><span>Copy</span>
                  </button>
                  <div className="export-wrap" ref={exportMenu}>
                    <button ref={exportButton} className="tool-button" disabled={!content} aria-label="Export transcript"
                      aria-controls="export-options" aria-expanded={exportOpen} onClick={() => setExportOpen(!exportOpen)}>
                      <Download size={16} /><span>Export</span><ChevronDown size={12} className="tool-caret" />
                    </button>
                    <div className="export-options" id="export-options" hidden={!exportOpen}>
                      <button onClick={() => download('txt')}>Plain text <span>.txt</span></button>
                      <button onClick={() => download('json')}>Structured data <span>.json</span></button>
                    </div>
                  </div>
                  <span className="tool-divider" />
                  <button className="tool-button clear-button" onClick={() => {
                    lab.clear(); scrollPinned.current = true; setExportOpen(false); setNotice('Transcript cleared.');
                  }} disabled={!content} aria-label="Clear transcript" title="Clear transcript">
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <div className="studio-mode">
                <div className="mode-selector" role="group" aria-label="Studio mode">
                  {!demo && <button type="button" aria-pressed={mode === 'stream'} disabled={lab.active && mode !== 'stream'}
                    onClick={() => setMode('stream')}>Single Stream</button>}
                  <button type="button" aria-pressed={mode === 'live'} disabled={lab.active && mode !== 'live'}
                    onClick={() => { setExportOpen(false); setMode('live'); }}>Live A/B</button>
                  <button type="button" aria-pressed={mode === 'saved'} disabled={lab.active}
                    onClick={() => { setExportOpen(false); setMode('saved'); }}>Saved A/B</button>
                </div>
                {mode === 'stream' && lab.captions.length > 0 && <span>Hover or select a word for segment details.</span>}
              </div>
              <div className="transcript-area" ref={scroller} tabIndex={mode === 'stream' ? 0 : -1} hidden={mode !== 'stream'}
                aria-label="Transcript workspace"
                onScroll={event => {
                  const el = event.currentTarget;
                  scrollPinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
                }}>
                {!content && <div className="empty">
                  <span className="empty-icon"><Mic size={24} aria-hidden="true" /></span>
                  <p className="empty-title">{lab.active ? 'Waiting for speech' : 'Start speaking. Your words will appear here.'}</p>
                  <p>{lab.active ? 'Your captions will appear here as you speak.' : 'Choose a model and press Start mic.'}</p>
                </div>}
                <CaptionLog captions={lab.captions} />
                {lab.interim && <p className="interim" lang={language === 'auto' ? undefined : language}><span>{lab.active ? 'Interim' : 'Unconfirmed'}</span>{lab.interim}</p>}
              </div>
              {mode === 'saved' && <Comparison />}
              {mode === 'live' && <LiveComparisonPanel
                results={lab.comparison} active={lab.active} pair={livePair} demo={demo}
                options={liveModels.map(model => ({
                  id: model.id, label: model.label, ready: liveModelReady(model.id), device: runtimes[model.id]?.device,
                }))}
                onSelect={selectLiveModel} onSwap={() => { if (!lab.active) setLivePair([livePair[1], livePair[0]]); }}
              />}

              {(!demo || mode === 'live') && <div className="capture">
                <button className="mic-button" data-active={lab.active} disabled={microphoneOffline || lab.phase === 'Stopping'}
                  onClick={() => {
                    if (lab.active) lab.stop();
                    else if (demo) lab.startDemo(livePair);
                    else if (mode === 'live') {
                      if (livePairReady) void lab.start(comparisonProvider(livePair), language, device);
                    }
                    else { setMode('stream'); void lab.start(provider, language, device, runtime); }
                  }}>
                  {lab.active ? <Square size={17} fill="currentColor" /> : demo ? <Play size={19} /> : <Mic size={19} />}
                  {lab.phase === 'Stopping' ? 'Finishing…' : demo ? (lab.active ? 'Stop demo' : 'Play sample')
                    : lab.active ? 'Stop mic' : 'Start mic'}
                </button>
                <div className="signal">
                  <span className="signal-caption">{demo ? 'Sample playback' : 'Microphone signal'}</span>
                  {demo ? <progress className="demo-progress" aria-label="Sample playback progress" max={5000} value={Math.min(lab.elapsed, 5000)} />
                    : <Waveform analyser={lab.analyser} />}
                  <span className="signal-label flex items-center gap-2" role="status" data-active={lab.active} data-phase={lab.phase}>
                    <span className="dot" />{demo ? (lab.active ? 'Playing' : 'Ready') : status}
                  </span>
                </div>
                <span className="capture-time"><Clock3 size={15} aria-hidden="true" />{clock(lab.elapsed)}</span>
              </div>}
            </section>

            <section className="performance" aria-labelledby="perf-title" hidden={mode === 'live'}>
              <div className="perf-header flex items-center justify-between">
                <h2 id="perf-title" className="flex items-center gap-2"><Activity size={17} aria-hidden="true" /> Session metrics</h2>
                <span>Measured during capture</span>
              </div>
              <dl className="metrics">
                {metrics.map(({label, value, icon: Icon, title}) => <div key={label} title={title}>
                  <dt><Icon size={15} aria-hidden="true" />{label}</dt><dd>{value}</dd>
                </div>)}
              </dl>
            </section>
          </div>
          {!demo && <aside className="studio-rail" aria-label="Studio inspector and accuracy">
            <section id="settings-panel" className="settings-panel" hidden={!settings} aria-labelledby="settings-title">
              <h2 id="settings-title">Session settings</h2>
              <div className="settings-grid">
                <label>Language
                  <div className="select-wrap">
                    <select value={language} disabled={lab.active} onChange={event => setLanguage(event.target.value as Language)}>
                      <option value="id-ID" disabled={!supports('id-ID')}>Indonesian</option>
                      <option value="en-US" disabled={!supports('en-US')}>English</option>
                      <option value="auto" disabled={!supports('auto')}>Auto detect{supports('auto') ? '' : ' · Model unsupported'}</option>
                    </select>
                    <ChevronDown aria-hidden="true" size={14} />
                  </div>
                </label>
                <label>Microphone
                  <div className="select-wrap">
                    <select value={device} disabled={lab.active} onChange={event => setDevice(event.target.value)}>
                      <option value="">Default microphone</option>
                      {device && !lab.devices.some(d => d.deviceId === device) && <option value={device}>Disconnected microphone</option>}
                      {lab.devices.filter(d => d.deviceId && d.deviceId !== 'default').map((d, i) =>
                        <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone ' + (i + 1)}</option>)}
                    </select>
                    <ChevronDown aria-hidden="true" size={14} />
                  </div>
                </label>
                <label>Endpoint
                  <input disabled value={mode === 'live' ? 'Two STT adapters'
                    : provider.healthPath
                    ? [runtime?.device, runtime?.host].filter(Boolean).join(' · ') || 'Server WebSocket'
                    : 'Managed by browser'} />
                </label>
              </div>
              <p>Microphone names become available after permission is granted. Sensitivity is managed by the browser.</p>
            </section>

            <details className="accuracy-panel" id="accuracy" ref={accuracyPanel}>
              <summary><span>STT accuracy</span><ChevronDown size={16} aria-hidden="true" /></summary>
              <div className="accuracy-content">
                <label htmlFor="accuracy-reference">Reference transcript</label>
                <p id="accuracy-help">Enter the exact words spoken. Scoring uses final captions and ignores case and punctuation.</p>
                <textarea id="accuracy-reference" aria-describedby="accuracy-help" rows={4}
                  value={reference} onChange={event => { setReference(event.target.value); setEvaluationError(''); }}
                  disabled={evaluating} />
                <button className="tool-button accuracy-button" disabled={evaluating || lab.active ||
                  (!lab.elapsed && !lab.captions.length) || !reference.trim()} onClick={scoreTranscript}>
                  {evaluating ? 'Calculating…' : 'Calculate accuracy'}
                </button>
                {evaluationError && <p className="accuracy-error" role="alert">{evaluationError}</p>}
                <dl className="metrics accuracy-metrics" aria-live="polite">
                  <div><dt>Word error rate</dt><dd>{quality ? errorRate.format(quality.word.rate) : 'N/A'}</dd></div>
                  <div><dt>Character error rate</dt><dd>{quality ? errorRate.format(quality.character.rate) : 'N/A'}</dd></div>
                  <div><dt>Substituted words</dt><dd>{quality?.word.substitutions ?? 'N/A'}</dd></div>
                  <div><dt>Missing words</dt><dd>{quality?.word.deletions ?? 'N/A'}</dd></div>
                  <div><dt>Extra words</dt><dd>{quality?.word.insertions ?? 'N/A'}</dd></div>
                </dl>
              </div>
            </details>
          </aside>}
        </div>

        <Benchmark demo={demo} />

        <footer className="footer flex items-start gap-2">
          <Mic size={14} aria-hidden="true" />
          <span>{demo ? 'The example runs entirely in this browser.' : mode === 'live' ? 'Both STT adapters receive the same microphone stream.'
            : provider.healthPath ? 'Audio is sent to the selected STT adapter.'
              : 'Audio may be processed by your browser’s speech service.'}</span>
        </footer>
      </main>
      <div className="toast" role="status">{notice && <span>{notice}</span>}</div>
    </div>
  );
}
