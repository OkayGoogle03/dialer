/* Turns one audio track into 16 kHz 16-bit mono PCM, 100 ms at a time, for live transcription.
 * A static file because the site's security policy only runs scripts from the site itself. */
/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000; // input samples for one output sample
    this.sum = 0;
    this.count = 0;
    this.n = 0;
    this.filled = 0;
    this.buffer = new Int16Array(1600);
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true; // nothing connected at this moment
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i];
      this.count += 1;
      this.n += 1;
      if (this.count >= this.ratio) {
        const v = this.sum / this.n;
        this.buffer[this.filled++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
        this.sum = 0;
        this.n = 0;
        this.count -= this.ratio;
        if (this.count < 0) this.count = 0;
        if (this.filled === this.buffer.length) {
          const out = this.buffer;
          this.port.postMessage(out.buffer, [out.buffer]);
          this.buffer = new Int16Array(1600);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm-16k', PcmProcessor);
