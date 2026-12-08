import { useEffect, useRef } from 'react';

export function Waveform({ analyser }: { analyser?: AnalyserNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;

    const samples = analyser ? new Float32Array(analyser.fftSize) : undefined;
    let width = 1;
    let height = 1;
    let frame = 0;
    let color = '';

    function draw() {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      if (analyser && samples) {
        analyser.getFloatTimeDomainData(samples);
        const points = Math.max(2, Math.floor(width));
        for (let i = 0; i < points; i++) {
          const progress = i / (points - 1);
          const sample = samples[Math.round(progress * (samples.length - 1))];
          const y = height / 2 - Math.max(-1, Math.min(1, sample * 3)) * (height / 2 - 2);
          if (i === 0) ctx.moveTo(0, y);
          else ctx.lineTo(progress * width, y);
        }
      } else {
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
      }
      ctx.stroke();
      if (analyser) frame = requestAnimationFrame(draw);
    }

    const resize = () => {
      width = Math.max(1, element.clientWidth);
      height = Math.max(1, element.clientHeight);
      const scale = window.devicePixelRatio;
      element.width = Math.ceil(width * scale);
      element.height = Math.ceil(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      color = getComputedStyle(element).getPropertyValue(analyser ? '--wave' : '--wave-idle').trim();
      cancelAnimationFrame(frame);
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const themeObserver = new MutationObserver(resize);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    resize();
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [analyser]);
  return <canvas className="waveform" ref={canvas} aria-hidden="true" />;
}
