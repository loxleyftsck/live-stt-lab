class PCMFrame extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(1280);
    this.index = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') {
        if (this.index) this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.index = 0;
        this.port.postMessage('stopped');
        this.stopped = true;
      }
    };
  }

  process(inputs) {
    if (this.stopped) return false;
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (const sample of samples) {
      const level = Math.max(-1, Math.min(1, sample));
      this.frame[this.index++] = level * (level < 0 ? 32768 : 32767);
      if (this.index === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(1280);
        this.index = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-frame', PCMFrame);
