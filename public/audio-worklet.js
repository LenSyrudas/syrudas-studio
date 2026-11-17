class EmitGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -48, minValue: -80, maxValue: 0, automationRate: 'k-rate' },
      { name: 'enabled', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ]
  }

  constructor() {
    super()
    this.gain = 1
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    if (!input?.length) return true
    let peak = 0
    for (const channel of input) {
      for (let index = 0; index < channel.length; index += 1) peak = Math.max(peak, Math.abs(channel[index]))
    }
    const threshold = 10 ** ((parameters.threshold[0] ?? -48) / 20)
    const enabled = (parameters.enabled[0] ?? 0) > 0.5
    const target = !enabled || peak >= threshold ? 1 : 0
    const smoothing = target > this.gain ? 0.35 : 0.025
    for (let channelIndex = 0; channelIndex < output.length; channelIndex += 1) {
      const source = input[Math.min(channelIndex, input.length - 1)]
      const destination = output[channelIndex]
      for (let index = 0; index < destination.length; index += 1) {
        this.gain += (target - this.gain) * smoothing
        destination[index] = (source[index] ?? 0) * this.gain
      }
    }
    return true
  }
}

registerProcessor('emit-gate', EmitGateProcessor)

// Plays back interleaved float32 stereo PCM pushed from the main thread
// (per-app loopback capture). Prebuffers ~85 ms, outputs silence on underrun,
// drops the oldest audio on overflow.
class AppAudioPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.capacity = 48000 * 2 * 2 // 2 s of interleaved stereo
    this.buffer = new Float32Array(this.capacity)
    this.readIndex = 0
    this.writeIndex = 0
    this.count = 0
    this.prebuffer = 4096 * 2
    this.started = false
    this.port.onmessage = (event) => {
      const chunk = event.data
      if (!(chunk instanceof Float32Array)) return
      for (let index = 0; index < chunk.length; index += 1) {
        if (this.count >= this.capacity) {
          this.readIndex = (this.readIndex + 1) % this.capacity
          this.count -= 1
        }
        this.buffer[this.writeIndex] = chunk[index]
        this.writeIndex = (this.writeIndex + 1) % this.capacity
        this.count += 1
      }
    }
  }

  process(_inputs, outputs) {
    const output = outputs[0]
    if (!output?.length) return true
    const frames = output[0].length
    const needed = frames * 2
    if (!this.started) {
      if (this.count < this.prebuffer) return true // silence until prebuffered
      this.started = true
    }
    if (this.count < needed) {
      this.started = false // underrun: re-prebuffer, emit silence this block
      return true
    }
    const channelCount = Math.min(2, output.length)
    for (let frame = 0; frame < frames; frame += 1) {
      for (let channel = 0; channel < channelCount; channel += 1) {
        output[channel][frame] = this.buffer[this.readIndex]
        this.readIndex = (this.readIndex + 1) % this.capacity
      }
    }
    this.count -= needed
    return true
  }
}

registerProcessor('app-audio-player', AppAudioPlayerProcessor)
