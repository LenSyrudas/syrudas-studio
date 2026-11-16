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
