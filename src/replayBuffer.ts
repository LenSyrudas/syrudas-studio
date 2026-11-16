export interface ReplayChunk {
  blob: Blob
  timestamp: number
}

export const MAX_REPLAY_BYTES = 512 * 1024 * 1024

export function trimReplayBuffer(chunks: ReplayChunk[], now: number, durationSeconds: number, maxBytes = MAX_REPLAY_BYTES): ReplayChunk[] {
  const [header, ...segments] = chunks
  if (!header || header.blob.size > maxBytes) return []
  const cutoff = now - Math.max(5, Math.min(300, durationSeconds)) * 1000
  const recent = segments.filter((chunk) => chunk.timestamp >= cutoff)
  // MediaRecorder writes the EBML/WebM initialization only in its first chunk.
  // Retain that chunk while rolling the timed media window or the saved file is invalid.
  const retained: ReplayChunk[] = [header]
  let bytes = header.blob.size
  for (let index = recent.length - 1; index >= 0; index--) {
    if (bytes + recent[index].blob.size > maxBytes) break
    retained.splice(1, 0, recent[index])
    bytes += recent[index].blob.size
  }
  return retained
}

export function replayBytes(chunks: ReplayChunk[]): number {
  return chunks.reduce((total, chunk) => total + chunk.blob.size, 0)
}
