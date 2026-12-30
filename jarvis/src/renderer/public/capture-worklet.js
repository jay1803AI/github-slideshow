// Groups microphone samples into 512-sample frames (32 ms at 16 kHz).
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.frame = new Float32Array(512); this.n = 0 }
  process(inputs) {
    const input = inputs[0][0]
    if (!input) return true
    for (let i = 0; i < input.length; i++) {
      this.frame[this.n++] = input[i]
      if (this.n === 512) { this.port.postMessage(this.frame, [this.frame.buffer]); this.frame = new Float32Array(512); this.n = 0 }
    }
    return true
  }
}
registerProcessor('capture', Capture)
