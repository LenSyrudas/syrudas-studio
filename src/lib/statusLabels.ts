/**
 * Human labels for the raw state enums carried by the native bridges and
 * platform controllers. Panels never print `status.state` verbatim — "idle",
 * "stopping" or "reconnecting" are engine words, not user words.
 */

export const recordingStateLabels: Record<string, string> = {
  idle: 'Ready',
  starting: 'Starting…',
  live: 'Recording',
  stopping: 'Finalizing…',
  stopped: 'Saved',
  error: 'Something went wrong',
}

export const connectionStateLabels: Record<string, string> = {
  idle: '',
  connecting: 'Connecting…',
  connected: 'Connected',
  disconnected: 'Disconnected',
  reconnecting: 'Reconnecting…',
  error: 'Connection error',
}

export const streamStateLabels: Record<string, string> = {
  idle: 'Ready',
  starting: 'Starting…',
  live: 'On air',
  stopping: 'Stopping…',
  stopped: 'Ready',
  error: 'Error',
}

export function labelFor(map: Record<string, string>, state: string | undefined): string {
  const label = map[state ?? '']
  if (label !== undefined) return label
  return state ? state.charAt(0).toUpperCase() + state.slice(1) : ''
}