import { useState } from 'react';
import { countPhrase, evaluateTranscript, transcriptTokens } from './accuracy';

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });

export function wordDifferences(left: string, right: string) {
  const reference = transcriptTokens(left);
  const hypothesis = transcriptTokens(right);
  const distances = Array.from({ length: reference.length + 1 }, () => new Uint32Array(hypothesis.length + 1));
  for (let i = 1; i <= reference.length; i++) distances[i][0] = i;
  for (let j = 1; j <= hypothesis.length; j++) distances[0][j] = j;
  for (let i = 1; i <= reference.length; i++) {
    for (let j = 1; j <= hypothesis.length; j++) {
      distances[i][j] = Math.min(
        distances[i - 1][j - 1] + Number(reference[i - 1] !== hypothesis[j - 1]),
        distances[i - 1][j] + 1,
        distances[i][j - 1] + 1,
      );
    }
  }
  let i = reference.length;
  let j = hypothesis.length;
  const differences: { left?: string; right?: string; rightIndex?: number }[] = [];
  while (i > 0 || j > 0) {
    if (i && j && distances[i][j] === distances[i - 1][j - 1] + Number(reference[i - 1] !== hypothesis[j - 1])) {
      if (reference[i - 1] !== hypothesis[j - 1]) {
        differences.push({ left: reference[i - 1], right: hypothesis[j - 1], rightIndex: j - 1 });
      }
      i--; j--;
    } else if (i && distances[i][j] === distances[i - 1][j] + 1) {
      differences.push({ left: reference[--i] });
    } else {
      --j;
      differences.push({ right: hypothesis[j], rightIndex: j });
    }
  }
  return differences.reverse();
}

export function HighlightedCaption({ reference, text }: { reference: string; text: string }) {
  const changed = new Set(wordDifferences(reference, text).map(edit => edit.rightIndex));
  const fragments = text.match(/[\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+/gu) ?? [];
  let word = 0;
  return fragments.map((fragment, index) =>
    /[\p{L}\p{N}\p{M}]/u.test(fragment) && changed.has(word++)
      ? <mark key={index}>{fragment}</mark> : fragment
  );
}

export function Comparison() {
  const [reference, setReference] = useState('');
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [term, setTerm] = useState('');
  const [result, setResult] = useState<{ reference: string; left: string; right: string; term: string }>();

  return (
    <form className="comparison" onSubmit={event => {
      event.preventDefault();
      setResult({ reference, left, right, term });
    }}>
      <div className="comparison-inputs">
        <label>Reference transcript (optional)
          <textarea value={reference} onChange={event => setReference(event.target.value)} maxLength={3000} />
        </label>
        <label>Model A transcript
          <textarea value={left} onChange={event => setLeft(event.target.value)} maxLength={3000} required />
        </label>
        <label>Model B transcript
          <textarea value={right} onChange={event => setRight(event.target.value)} maxLength={3000} required />
        </label>
      </div>
      <label>Word or phrase to check (optional)
        <input value={term} maxLength={120} onChange={event => setTerm(event.target.value)} />
      </label>
      <button type="submit" className="tool-button">Compare transcripts</button>
      {result && <div className="comparison-results" aria-live="polite">
        {[{ label: 'Model A', text: result.left, other: result.right },
          { label: 'Model B', text: result.right, other: result.left }].map(({ label, text, other }) => {
          const score = evaluateTranscript(result.reference, text);
          const phrase = transcriptTokens(result.term);
          const expected = countPhrase(transcriptTokens(result.reference), phrase);
          const observed = countPhrase(transcriptTokens(text), phrase);
          return <article className="comparison-result" key={label}>
            <h3>{label}</h3>
            <p><HighlightedCaption text={text} reference={result.reference || other} /></p>
            {score && <dl>
              <div><dt>WER</dt><dd>{percent.format(score.word.rate)}</dd></div>
              <div><dt>CER</dt><dd>{percent.format(score.character.rate)}</dd></div>
            </dl>}
            {score && phrase.length > 0 && <p>
              “{result.term}” occurrences: {observed} in caption, {expected} in reference
              {' · '}{Math.max(0, expected - observed)} missing · {Math.max(0, observed - expected)} extra
            </p>}
          </article>;
        })}
      </div>}
    </form>
  );
}
