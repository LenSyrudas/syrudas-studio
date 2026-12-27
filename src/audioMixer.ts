import type { AudioFilterSettings, MediaSource } from './types/studio'

export const defaultAudioFilters: AudioFilterSettings = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: false,
  gateEnabled: false,
  gateThreshold: -48,
  compressorEnabled: true,
  compressorThreshold: -18,
  compressorRatio: 4,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  limiterEnabled: true,
}

interface Channel {
  id: string
  source: MediaStreamAudioSourceNode
  highpass: BiquadFilterNode
  gate: AudioWorkletNode | null
  eqLow: BiquadFilterNode
  eqMid: BiquadFilterNode
  eqHigh: BiquadFilterNode
  compressor: DynamicsCompressorNode
  limiter: DynamicsCompressorNode
  gain: GainNode
  analyser: AnalyserNode
  busMain: GainNode
  busVertical: GainNode
  /** Twitch VOD / clean-feed bus: sources excluded here are muted on saved VODs. */
  busVod: GainNode
  monitor: GainNode
  /** Per-bus gains for custom per-platform mixes, keyed by mix id. */
  customGains: Map<string, GainNode>
  generation: number
}

/** A named custom mix bus: per-source mutes via channel gains, master volume here. */
interface CustomBus {
  gain: GainNode
  destination: MediaStreamAudioDestinationNode
  volume: number
  mutedSources: string[]
}

export class AudioMixerEngine {
  private context: AudioContext | null = null
  private mix: MediaStreamAudioDestinationNode | null = null
  private verticalMix: MediaStreamAudioDestinationNode | null = null
  private vodMix: MediaStreamAudioDestinationNode | null = null
  private customBuses = new Map<string, CustomBus>()
  private worklet: Promise<void> | null = null
  private channels = new Map<string, Channel>()
  private levelsCallback: ((levels: Record<string, number>) => void) | null = null
  private meterFrame = 0
  private lastMeterUpdate = 0

  private ensureContext() {
    if (!this.context) {
      // Pin 48 kHz like the app-audio bridge: a context left at the device
      // default (44.1k/96k gaming headsets, DACs) runs its render thread at a
      // different rate than the 48 kHz capture worklets feeding it, and the
      // cross-rate FIFO starves/overflows into constant scrambled noise.
      this.context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
      this.mix = this.context.createMediaStreamDestination()
      // Second summing bus for the vertical (9:16) track's independent encoder.
      this.verticalMix = this.context.createMediaStreamDestination()
      // Third bus: the Twitch VOD / clean recording feed (music can be excluded).
      this.vodMix = this.context.createMediaStreamDestination()
      this.worklet = this.context.audioWorklet.addModule(`${import.meta.env.BASE_URL}audio-worklet.js`)
      this.startMetering()
    }
    if (this.context.state === 'suspended') void this.context.resume()
    return this.context
  }

  private startMetering() {
    const update = (time: number) => {
      if (time - this.lastMeterUpdate > 80) {
        const levels: Record<string, number> = {}
        for (const [id, channel] of this.channels) {
          const values = new Float32Array(channel.analyser.fftSize)
          channel.analyser.getFloatTimeDomainData(values)
          let sum = 0
          for (const value of values) sum += value * value
          levels[id] = Math.min(1, Math.sqrt(sum / values.length) * 4)
        }
        this.levelsCallback?.(levels)
        this.lastMeterUpdate = time
      }
      this.meterFrame = requestAnimationFrame(update)
    }
    this.meterFrame = requestAnimationFrame(update)
  }

  onLevels(callback: (levels: Record<string, number>) => void) {
    this.levelsCallback = callback
  }

  private async createChannel(media: MediaSource, generation: number) {
    const context = this.ensureContext()
    try { await this.worklet } catch { /* The mixer still works without the optional gate worklet. */ }
    if (this.channels.has(media.id) || !media.stream?.getAudioTracks().length || !this.context) return
    const source = context.createMediaStreamSource(media.stream)
    const highpass = context.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 55
    let gate: AudioWorkletNode | null = null
    try { gate = new AudioWorkletNode(context, 'emit-gate') } catch { /* Optional on browsers without worklets. */ }
    const eqLow = context.createBiquadFilter()
    eqLow.type = 'lowshelf'
    eqLow.frequency.value = 180
    const eqMid = context.createBiquadFilter()
    eqMid.type = 'peaking'
    eqMid.frequency.value = 1800
    eqMid.Q.value = 0.8
    const eqHigh = context.createBiquadFilter()
    eqHigh.type = 'highshelf'
    eqHigh.frequency.value = 6500
    const compressor = context.createDynamicsCompressor()
    compressor.attack.value = 0.006
    compressor.release.value = 0.18
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -2
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.002
    limiter.release.value = 0.08
    const gain = context.createGain()
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    const busMain = context.createGain()
    const busVertical = context.createGain()
    const busVod = context.createGain()
    const monitor = context.createGain()
    const channel: Channel = { id: media.id, source, highpass, gate, eqLow, eqMid, eqHigh, compressor, limiter, gain, analyser, busMain, busVertical, busVod, monitor, customGains: new Map(), generation }
    this.channels.set(media.id, channel)
    this.updateChannel(channel, media)
  }

  private updateChannel(channel: Channel, media: MediaSource) {
    const context = this.context!
    const filters = media.filters ?? defaultAudioFilters
    channel.source.disconnect()
    channel.highpass.disconnect()
    channel.gate?.disconnect()
    channel.eqLow.disconnect()
    channel.eqMid.disconnect()
    channel.eqHigh.disconnect()
    channel.compressor.disconnect()
    channel.limiter.disconnect()
    channel.gain.disconnect()
    channel.busMain.disconnect()
    channel.busVertical.disconnect()
    channel.busVod.disconnect()
    channel.monitor.disconnect()
    for (const customGain of channel.customGains.values()) customGain.disconnect()
    let tail: AudioNode = channel.source
    tail.connect(channel.highpass)
    tail = channel.highpass
    if (channel.gate) {
      channel.gate.parameters.get('enabled')!.value = filters.gateEnabled ? 1 : 0
      channel.gate.parameters.get('threshold')!.value = filters.gateThreshold
      tail.connect(channel.gate)
      tail = channel.gate
    }
    channel.eqLow.gain.value = filters.eqLow
    channel.eqMid.gain.value = filters.eqMid
    channel.eqHigh.gain.value = filters.eqHigh
    tail.connect(channel.eqLow).connect(channel.eqMid).connect(channel.eqHigh)
    tail = channel.eqHigh
    if (filters.compressorEnabled) {
      channel.compressor.threshold.value = filters.compressorThreshold
      channel.compressor.ratio.value = filters.compressorRatio
      tail.connect(channel.compressor)
      tail = channel.compressor
    }
    if (filters.limiterEnabled) {
      tail.connect(channel.limiter)
      tail = channel.limiter
    }
    channel.gain.gain.setTargetAtTime(media.muted ? 0 : media.volume / 100, context.currentTime, 0.015)
    tail.connect(channel.gain).connect(channel.analyser)
    // Bus splitting: each source can feed the main program bus, the vertical
    // bus, both, or neither — independent of its volume/mute, which apply first.
    channel.busMain.gain.setTargetAtTime(media.mixMain === false ? 0 : 1, context.currentTime, 0.015)
    channel.busVertical.gain.setTargetAtTime(media.mixVertical === false ? 0 : 1, context.currentTime, 0.015)
    channel.busVod.gain.setTargetAtTime(media.mixVod === false ? 0 : 1, context.currentTime, 0.015)
    channel.analyser.connect(channel.busMain).connect(this.mix!)
    channel.analyser.connect(channel.busVertical).connect(this.verticalMix!)
    channel.analyser.connect(channel.busVod).connect(this.vodMix!)
    // Custom per-platform buses: a source is either audible on the bus or
    // silenced for that platform; the bus master gain applies on top.
    for (const [mixId, bus] of this.customBuses) {
      let customGain = channel.customGains.get(mixId)
      if (!customGain) {
        customGain = context.createGain()
        channel.customGains.set(mixId, customGain)
      }
      customGain.gain.setTargetAtTime(bus.mutedSources.includes(channel.id) ? 0 : 1, context.currentTime, 0.015)
      channel.analyser.connect(customGain).connect(bus.gain)
    }
    channel.monitor.gain.value = media.monitor && !media.muted ? media.volume / 100 : 0
    channel.analyser.connect(channel.monitor).connect(context.destination)
  }

  async sync(sources: MediaSource[]) {
    const audioSources = sources.filter((source) => source.status === 'connected' && source.stream?.getAudioTracks().length)
    const ids = new Set(audioSources.map((source) => source.id))
    for (const [id, channel] of this.channels) {
      if (!ids.has(id)) {
        channel.source.disconnect()
        channel.monitor.disconnect()
        for (const customGain of channel.customGains.values()) customGain.disconnect()
        this.channels.delete(id)
      }
    }
    await Promise.all(audioSources.map(async (source) => {
      const existing = this.channels.get(source.id)
      if (!existing) await this.createChannel(source, 0)
      else this.updateChannel(existing, source)
    }))
  }

  /**
   * Route monitor (local listen) playback to a specific hardware output
   * device (headphones, speakers, a capture HDMI loopback, …).
   * Only the local monitoring path changes: the program/vertical/VOD mixes
   * feeding dest encoders are unaffected. Empty string restores OS default.
   */
  async setMonitorSink(deviceId: string): Promise<void> {
    const context = this.ensureContext() as AudioContext & { setSinkId?: (id: string) => Promise<void> }
    if (!context.setSinkId) throw new Error('This environment cannot pick a monitor output device')
    await context.setSinkId(deviceId)
  }

  getProgramStream() {
    return this.mix?.stream ?? null
  }

  /** The vertical track's independent mix — same per-source processing, its own bus. */
  getVerticalStream() {
    return this.verticalMix?.stream ?? null
  }

  /** The Twitch VOD / clean-feed mix — sources with mixVod off are silent here. */
  getVodStream() {
    return this.vodMix?.stream ?? null
  }

  getChannelStream(id: string) {
    const channel = this.channels.get(id)
    if (!channel || !this.context) return null
    const destination = this.context.createMediaStreamDestination()
    channel.analyser.connect(destination)
    return destination.stream
  }

  /**
   * Create, update, or remove a custom per-platform mix bus. Updating an
   * existing bus applies live — a running stream hears the change immediately.
   * Pass null to tear the bus down.
   */
  setCustomMix(id: string, config: { volume: number; mutedSources: string[] } | null) {
    if (!config) {
      const bus = this.customBuses.get(id)
      if (bus) {
        for (const channel of this.channels.values()) {
          channel.customGains.get(id)?.disconnect()
          channel.customGains.delete(id)
        }
        bus.gain.disconnect()
        this.customBuses.delete(id)
      }
      return
    }
    const context = this.ensureContext()
    let bus = this.customBuses.get(id)
    if (!bus) {
      const gain = context.createGain()
      const destination = context.createMediaStreamDestination()
      gain.connect(destination)
      bus = { gain, destination, volume: 100, mutedSources: [] }
      this.customBuses.set(id, bus)
    }
    bus.volume = Math.max(0, Math.min(100, config.volume))
    bus.mutedSources = config.mutedSources
    bus.gain.gain.setTargetAtTime(bus.volume / 100, context.currentTime, 0.015)
    // Re-run channel wiring so every source gains (or updates) its bus tap.
    for (const channel of this.channels.values()) {
      let customGain = channel.customGains.get(id)
      if (!customGain) {
        customGain = context.createGain()
        channel.customGains.set(id, customGain)
      }
      customGain.disconnect()
      customGain.gain.setTargetAtTime(bus.mutedSources.includes(channel.id) ? 0 : 1, context.currentTime, 0.015)
      channel.analyser.connect(customGain).connect(bus.gain)
    }
  }

  /** The live audio stream for a custom mix bus — feed it to an encode session. */
  getCustomMixStream(id: string) {
    return this.customBuses.get(id)?.destination.stream ?? null
  }

  async dispose() {
    cancelAnimationFrame(this.meterFrame)
    this.channels.clear()
    this.customBuses.clear()
    await this.context?.close()
    this.context = null
    this.mix = null
    this.verticalMix = null
    this.vodMix = null
  }
}
