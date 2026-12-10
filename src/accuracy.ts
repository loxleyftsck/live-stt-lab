export const normalization = 'nfkc-lowercase-alphanumeric-v1';

export function transcriptTokens(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
}

export function countPhrase(tokens: string[], phrase: string[]): number {
  if (!phrase.length) return 0;
  let count = 0;
  for (let i = 0; i <= tokens.length - phrase.length; i++) {
    if (phrase.every((word, index) => tokens[i + index] === word)) count++;
  }
  return count;
}

export function latencyPercentiles(values: (number | undefined)[]) {
  const sorted = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return undefined;
  return {
    count: n,
    p50: Math.round((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2),
    p90: sorted[Math.ceil(n * 0.9) - 1],
  };
}

type Edits = { substitutions: number; deletions: number; insertions: number };

function align(reference: string[], hypothesis: string[]): Edits {
  let start = 0;
  let endRef = reference.length;
  let endHyp = hypothesis.length;
  while (start < endRef && start < endHyp && reference[start] === hypothesis[start]) start++;
  while (start < endRef && start < endHyp && reference[endRef - 1] === hypothesis[endHyp - 1]) {
    endRef--;
    endHyp--;
  }

  const width = endHyp - start + 1;
  let previous = new Uint32Array(width * 3);
  let current = new Uint32Array(width * 3);
  for (let j = 1; j < width; j++) previous[j * 3] = j;

  for (let i = start; i < endRef; i++) {
    current[0] = current[2] = i - start + 1;
    for (let column = 1; column < width; column++) {
      const j = column * 3;
      const substitution = Number(reference[i] !== hypothesis[start + column - 1]);
      let cost = previous[j - 3] + substitution;
      let substitutions = previous[j - 2] + substitution;
      let deletions = previous[j - 1];
      if (previous[j] + 1 < cost) {
        cost = previous[j] + 1;
        substitutions = previous[j + 1];
        deletions = previous[j + 2] + 1;
      }
      if (current[j - 3] + 1 < cost) {
        cost = current[j - 3] + 1;
        substitutions = current[j - 2];
        deletions = current[j - 1];
      }
      current[j] = cost;
      current[j + 1] = substitutions;
      current[j + 2] = deletions;
    }
    [previous, current] = [current, previous];
  }

  const last = (width - 1) * 3;
  const substitutions = previous[last + 1];
  const deletions = previous[last + 2];
  return { substitutions, deletions, insertions: previous[last] - substitutions - deletions };
}

function score(reference: string[], hypothesis: string[]) {
  const edits = align(reference, hypothesis);
  const errors = edits.substitutions + edits.deletions + edits.insertions;
  return { ...edits, errors, referenceCount: reference.length, rate: errors / reference.length };
}

export function evaluateTranscript(reference: string, hypothesis: string) {
  const refWords = transcriptTokens(reference);
  if (!refWords.length) return null;
  const hypWords = transcriptTokens(hypothesis);
  return {
    normalization,
    word: score(refWords, hypWords),
    character: score(Array.from(refWords.join(' ')), Array.from(hypWords.join(' '))),
  };
}
