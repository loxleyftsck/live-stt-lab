import { BarChart3 } from 'lucide-react';

export function Benchmark({ demo = false }: { demo?: boolean }) {
  return (
    <section className="benchmark-panel" aria-labelledby="benchmark-title">
      <header className="benchmark-header">
        <div>
          <h2 id="benchmark-title"><BarChart3 size={18} aria-hidden="true" /> Benchmark</h2>
          <p>{demo ? 'Demo timings are illustrative. Paste example captions into Saved A/B to calculate WER and CER.'
            : 'Replay the same audio in Live A/B to compare caption latency. Use a corrected reference in Saved A/B to calculate WER and CER.'}</p>
        </div>
        <a className="tool-button" href="#studio">Open studio</a>
      </header>
    </section>
  );
}
