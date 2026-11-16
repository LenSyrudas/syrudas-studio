export async function finishNativeCapture<T>(
  deliveryQueue: Promise<unknown>,
  stop: () => Promise<T>,
  timeoutMs = 5000,
): Promise<T> {
  // Closing native input releases a frame write blocked on backpressure. Waiting
  // for that write before calling stop can otherwise deadlock the whole session.
  const stopping = stop()
  stopping.catch(() => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      deliveryQueue.catch(() => undefined),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  return stopping
}
