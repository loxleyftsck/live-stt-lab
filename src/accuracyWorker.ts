import { evaluateTranscript } from './accuracy';

self.onmessage = ({ data }: MessageEvent<{ reference: string; hypothesis: string }>) => {
  self.postMessage(evaluateTranscript(data.reference, data.hypothesis));
};
