/* No audio output or storage; batch input samples for the form controller. */
class NavigatorVoicePCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(1024);
    this.used = 0;
  }
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (let i=0; i<mono.length; i++) {
      this.buffer[this.used++] = mono[i];
      if (this.used === this.buffer.length) {
        this.port.postMessage(this.buffer,[this.buffer.buffer]);
        this.buffer = new Float32Array(1024);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor('navigator-voice-pcm',NavigatorVoicePCM);
