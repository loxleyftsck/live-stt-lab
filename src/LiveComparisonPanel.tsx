import { useEffect, useRef } from 'react';
import { ArrowLeftRight, ChevronDown } from 'lucide-react';
import { latencyPercentiles } from './accuracy';
import { HighlightedCaption, wordDifferences } from './Comparison';
import { getLiveModel } from './liveCompare';
import type { LiveComparison, LiveModelId, LivePair } from './liveCompare';

const ms = (value?: number) => value === undefined ? 'N/A' : Math.round(value) + ' ms';

type ModelOption = { id: LiveModelId; label: string; ready: boolean; device?: 'GPU' | 'CPU' };

export function LiveComparisonPanel({ results, active, pair, options, onSelect, onSwap, demo = false }: {
  results: LiveComparison;
  active: boolean;
  pair: LivePair;
  options: ModelOption[];
  onSelect: (side: 0 | 1, id: LiveModelId) => void;
  onSwap: () => void;
  demo?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [left, right] = pair.map(getLiveModel);
  const indexes = new Set(pair.flatMap(id => results[id]?.segments.map(segment => segment.id) ?? []));
  const ids = [...indexes].sort((a, b) => a - b);
  const tracks = pair.map(id => ({ ...getLiveModel(id), view: results[id] }));
  useEffect(() => {
    const node = scroller.current;
    if (node && pinned.current) node.scrollTop = node.scrollHeight;
  }, [results]);

  return (
    <section className="comparison live-comparison" aria-label="Live model comparison">
      <div className="live-pair-controls">
        {([0, 1] as const).map(side => (
          <label key={side} className={'live-pair-field live-pair-field-' + side}>
            {side === 0 ? 'Model A' : 'Model B'}
            <div className="select-wrap">
              <select value={pair[side]} disabled={active} onChange={event => onSelect(side, event.target.value as LiveModelId)}>
                {options.map(model => (
                  <option key={model.id} value={model.id} disabled={!model.ready || model.id === pair[1 - side]}>
                    {model.label}{demo ? ' · Mock' : model.ready ? ' · ' + model.device : ' · Offline'}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </label>
        ))}
        <button type="button" className="icon-button swap-models" disabled={active} onClick={onSwap} aria-label="Swap models">
          <ArrowLeftRight size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="live-compare-grid">
        {tracks.map(model => (
          <div key={model.id} className="live-model">
            <h3>{model.label}</h3>
            <dl>
              <div><dt>Latest first caption</dt><dd>{ms(model.view?.firstMs)}</dd></div>
              <div><dt>Latest finalization</dt><dd>{ms(model.view?.finalMs)}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      <div className="live-comparison-results" ref={scroller} tabIndex={0} role="log" aria-label="Live side-by-side captions"
        aria-relevant="additions" onScroll={({ currentTarget: node }) => {
          pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 28;
        }}>
        {!ids.length && !tracks.some(model => model.view?.interim) &&
          <p className="compare-placeholder">{active ? 'Waiting for both adapters.'
            : demo ? 'Play the sample to compare two mock adapters.' : 'Start mic to compare both models on the same audio.'}</p>}
        {ids.map(id => {
          const a = results[left.id]?.segments.find(segment => segment.id === id);
          const b = results[right.id]?.segments.find(segment => segment.id === id);
          return (
            <div key={id} className="live-compare-grid live-compare-row">
              {[{ model: left, caption: a, other: b }, { model: right, caption: b, other: a }].map(({ model, caption, other }) => (
                <div key={model.id} aria-label={model.label + ' segment ' + id}>
                  <p>{caption?.text
                    ? (other ? <HighlightedCaption text={caption.text} reference={other.text} /> : caption.text)
                    : <span className="compare-pending">{caption ? 'No caption' : active ? 'Waiting for final' : 'No final received'}</span>}</p>
                  {caption?.text && <small className="live-segment-time">First {ms(caption.firstMs)} · Final {ms(caption.finalMs)}</small>}
                </div>
              ))}
            </div>
          );
        })}
        {tracks.some(model => model.view?.interim) && (
          <div className="live-compare-grid live-compare-draft">
            {tracks.map(model => (
              <p key={model.id}>{model.view?.interim && <><span>Interim</span> {model.view.interim}</>}</p>
            ))}
          </div>
        )}
      </div>
      <p className="comparison-note">{demo ? 'Both mock adapters use the same sample script. All timings are simulated.'
        : 'Both models receive the same audio. Differences are highlighted once both finals arrive. Latency is measured while both models run.'}</p>
      {!active && ids.length > 0 && (
        <section className="live-session-review" aria-label="Live A/B session results">
          <h3>Segment latency</h3>
          <div className="live-compare-grid">
            {tracks.map(model => <article key={model.id}>
              <h4>{model.label}</h4>
              {(['firstMs', 'finalMs'] as const).map(metric => {
                const summary = latencyPercentiles((model.view?.segments ?? []).map(segment => segment[metric]));
                return <p key={metric}>{metric === 'firstMs' ? 'First caption' : 'Finalization'} · {summary
                  ? `P50 ${ms(summary.p50)} · P90 ${ms(summary.p90)} (n = ${summary.count})`
                  : 'No measured segments'}</p>;
              })}
            </article>)}
          </div>
          <h3>Final conversation</h3>
          <div className="live-compare-grid">
            {tracks.map(model => (
              <article key={model.id}>
                <h4>{model.label}</h4>
                <p>{ids.map(id => model.view?.segments.find(segment => segment.id === id)?.text)
                  .filter(Boolean).join(' ') || 'No final caption'}</p>
              </article>
            ))}
          </div>
          <h3>Word differences</h3>
          <ul>
            {ids.map(id => {
              const a = results[left.id]?.segments.find(segment => segment.id === id);
              const b = results[right.id]?.segments.find(segment => segment.id === id);
              if (!a || !b) return <li key={id}>Segment {id} · No final received from {a ? right.label : left.label}</li>;
              const edits = wordDifferences(a.text, b.text);
              return <li key={id}>Segment {id} · {edits.length
                ? edits.map(edit => (edit.left ?? '—') + ' → ' + (edit.right ?? '—')).join(' · ')
                : 'No word differences'}</li>;
            })}
          </ul>
          <p className="comparison-note">{left.label} → {right.label}. A dash means the model did not return that word.</p>
        </section>
      )}
    </section>
  );
}
