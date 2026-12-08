import type { LiveComparison, LivePair, LiveTrack } from './liveCompare';
import type { ProviderSession } from './provider';

const examples = [
  { a: 'The blue notebook is on the desk.', b: 'The blue notebook is on the deck.' },
  { a: 'Tolong cek task sebelum demo.', b: 'Tolong cek tes sebelum demo.' },
  { a: 'Please open the next page.', b: 'Please open the next page.' },
];

export function startMockComparison(pair: LivePair, publish: (result: LiveComparison) => void,
  finish: () => void): ProviderSession {
  const pending: number[] = [];
  const results: LiveComparison = {};
  const flush: (() => void)[] = [];
  const schedule = (delay: number, fn: () => void) => pending.push(window.setTimeout(fn, delay));
  const dispose = () => pending.forEach(id => window.clearTimeout(id));
  let current = -1;

  for (const id of pair) results[id] = { segments: [], interim: '' };
  examples.forEach((example, index) => {
    const start = index * 1700;
    schedule(start, () => { current = index; });
    for (const id of pair) {
      const fast = id === 'adapter-a';
      const text = fast ? example.a : example.b;
      const firstMs = fast ? 240 + index * 16 : 410 + index * 21;
      const finalMs = fast ? 180 + index * 11 : 320 + index * 13;
      const view = results[id] as LiveTrack;
      const finalize = () => {
        if (view.segments.some(segment => segment.id === index + 1)) return;
        view.segments = [...view.segments, { id: index + 1, text, firstMs, finalMs }];
        view.interim = '';
        view.firstMs = firstMs;
        view.finalMs = finalMs;
      };
      const previous = flush[index];
      flush[index] = () => { previous?.(); finalize(); };
      schedule(start + firstMs, () => {
        view.interim = text.split(' ').slice(0, 4).join(' ');
        view.firstMs = firstMs;
        publish({ ...results });
      });
      schedule(start + 950 + finalMs, () => {
        finalize();
        publish({ ...results });
      });
    }
  });
  schedule(5000, finish);

  return {
    stop() {
      dispose();
      flush[current]?.();
      publish({ ...results });
      schedule(180, finish);
    },
    clear() {},
    dispose,
  };
}
