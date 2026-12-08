export type PcmCapture = { stop(): void; dispose(): void };

export async function openPcmCapture(track: MediaStreamTrack, context: AudioContext,
  cancelled: () => boolean, receive: (frame: ArrayBuffer | 'stopped') => void): Promise<PcmCapture | undefined> {
  if (context.sampleRate !== 16000) throw new Error('This browser could not supply 16 kHz audio.');
  await context.audioWorklet.addModule('/pcm-frame.js');
  if (cancelled()) return undefined;
  const source = context.createMediaStreamSource(new MediaStream([track]));
  const worklet = new AudioWorkletNode(context, 'pcm-frame', { channelCount: 1, channelCountMode: 'explicit' });
  const gain = context.createGain();
  gain.gain.value = 0;
  worklet.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | 'stopped'>) => receive(data);
  source.connect(worklet).connect(gain).connect(context.destination);
  return {
    stop() { worklet.port.postMessage('stop'); },
    dispose() {
      worklet.port.onmessage = null;
      worklet.port.close();
      source.disconnect();
      worklet.disconnect();
      gain.disconnect();
    },
  };
}
