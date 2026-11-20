// Renderer-side bridge for per-app audio capture. Each captured process gets
// a dedicated AudioContext at 48 kHz with an app-audio-player worklet fed by
// PCM chunks from the native helper; the worklet drains into a
// MediaStreamAudioDestinationNode whose stream the audio mixer consumes like
// any other source.

interface AppAudioEntry {
  context: AudioContext
  destination: MediaStreamAudioDestinationNode
  worklet: AudioWorkletNode | null
  pending: Float32Array[]
}

const entries = new Map<string, AppAudioEntry>()

function attachWorklet(id: string, entry: AppAudioEntry) {
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/'
  entry.context.audioWorklet
    .addModule(`${base}audio-worklet.js`)
    .then(() => {
      if (!entries.has(id)) return
      const worklet = new AudioWorkletNode(entry.context, 'app-audio-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] })
      worklet.connect(entry.destination)
      entry.worklet = worklet
      for (const chunk of entry.pending) worklet.port.postMessage(chunk, [chunk.buffer])
      entry.pending = []
    })
    .catch(() => { /* Worklets unavailable — the stream simply stays silent. */ })
}

/** Create (or fetch) the mixer-facing stream for a captured app. */
export function ensureAppAudioStream(id: string): MediaStream {
  let entry = entries.get(id)
  if (!entry) {
    const context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    const destination = context.createMediaStreamDestination()
    entry = { context, destination, worklet: null, pending: [] }
    entries.set(id, entry)
    attachWorklet(id, entry)
  }
  if (entry.context.state === 'suspended') void entry.context.resume()
  return entry.destination.stream
}

/** Feed one interleaved float32 stereo chunk (48 kHz) to a captured app. */
export function pushAppAudioPcm(id: string, data: ArrayBuffer | Uint8Array) {
  const entry = entries.get(id)
  if (!entry) return
  // Electron's structured clone delivers a Node Buffer as a Uint8Array, NOT an
  // ArrayBuffer — `new Float32Array(uint8)` would copy byte VALUES (0–255)
  // instead of reinterpreting the bytes, turning all audio into static.
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const aligned = bytes.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0 ? bytes : bytes.slice()
  const chunk = new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / Float32Array.BYTES_PER_ELEMENT))
  if (entry.worklet) entry.worklet.port.postMessage(chunk, [chunk.buffer])
  else if (entry.pending.length < 200) entry.pending.push(chunk)
}

/** Tear the context down when the source is removed or disconnected. */
export function destroyAppAudioStream(id: string) {
  const entry = entries.get(id)
  if (!entry) return
  entries.delete(id)
  entry.worklet?.disconnect()
  void entry.context.close().catch(() => {})
}
