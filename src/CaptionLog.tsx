import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { providers } from './provider';
import type { Caption } from './provider';

type Inspection = { caption: Caption; anchor: HTMLButtonElement };
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });

export function CaptionLog({ captions }: { captions: Caption[] }) {
  const [inspection, setInspection] = useState<Inspection>();
  const tooltipId = useId();
  const active = inspection && inspection.anchor.isConnected && captions.includes(inspection.caption) ? inspection : undefined;

  useEffect(() => {
    if (!active) return;
    const close = () => setInspection(undefined);
    const keyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.caption-word, .word-tooltip')) close();
    };
    document.addEventListener('keydown', keyDown);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [active]);

  const rect = active?.anchor.getBoundingClientRect();
  const headerBottom = rect ? document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0 : 0;
  const above = Boolean(rect && rect.top - headerBottom > 125);
  const provider = providers.find(model => model.id === active?.caption.provider);

  return (
    <div className="finals" role="log" aria-label="Final transcript" aria-relevant="additions text"
      onPointerLeave={({ relatedTarget }) => {
        if (!(relatedTarget instanceof Element) || !relatedTarget.closest('.word-tooltip')) setInspection(undefined);
      }}>
      {captions.map((caption, lineIndex) => (
        <p key={lineIndex} lang={caption.language === 'auto' ? undefined : caption.language}>
          {caption.text.split(/(\s+)/u).filter(Boolean).map((part, index) => (
            /\S/u.test(part) ? (
              <button className="caption-word" key={index} type="button" tabIndex={index === 0 ? 0 : -1}
                aria-describedby={active?.caption === caption
                  && active.anchor.dataset.word === String(index) ? tooltipId : undefined}
                data-word={index}
                onPointerEnter={event => setInspection({ caption, anchor: event.currentTarget })}
                onFocus={event => setInspection({ caption, anchor: event.currentTarget })}
                onBlur={() => setInspection(undefined)}
                onClick={event => setInspection({ caption, anchor: event.currentTarget })}
                onKeyDown={event => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  const words = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
                  const next = words[words.indexOf(event.currentTarget) + (event.key === 'ArrowLeft' ? -1 : 1)];
                  if (next) {
                    event.preventDefault();
                    next.focus({ preventScroll: true });
                  }
                }}>{part}</button>
            ) : part
          ))}
        </p>
      ))}
      {active && rect && createPortal(
        <div className="word-tooltip" id={tooltipId} role="tooltip" data-above={above}
          style={{ top: above ? rect.top : rect.bottom, left: Math.max(10, Math.min(rect.left, window.innerWidth - 258)) }}
          onPointerLeave={() => setInspection(undefined)}>
          <strong>{provider?.label ?? active.caption.provider}</strong>
          {active.caption.runtime && <span className="word-runtime">
            {[active.caption.runtime.device, active.caption.runtime.precision?.toUpperCase(), active.caption.runtime.host]
              .filter(Boolean).join(' · ')}
          </span>}
          <dl>
            {active.caption.detectedLanguage && <div><dt>Detected language</dt><dd>{active.caption.detectedLanguage}</dd></div>}
            <div><dt>Segment confidence</dt><dd>{active.caption.confidence === undefined ? 'N/A' : percent.format(active.caption.confidence)}</dd></div>
            <div><dt>Segment finalization</dt><dd>{active.caption.finalizationMs === undefined ? 'N/A' : Math.round(active.caption.finalizationMs) + ' ms'}</dd></div>
          </dl>
        </div>, active.anchor.closest('main') ?? document.body
      )}
    </div>
  );
}
