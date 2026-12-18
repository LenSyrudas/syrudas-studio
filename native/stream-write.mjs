// Backpressure must not keep a capture session alive after its input closes.
// A write into a pipe whose reader died fails asynchronously (EPIPE); streams
// get one permanent swallow-handler so that cannot surface as an uncaught
// exception in the main process. Callers that need the failure still see it:
// the error listeners below reject the awaited write.
const swallower = () => {}
function guardStream(stream) {
  if (stream && !stream.__syrudasErrorGuarded) {
    stream.__syrudasErrorGuarded = true
    stream.on('error', swallower)
  }
  return stream
}

export async function writeToStream(stream, buffer) {
  if (!stream || stream.destroyed || !stream.writable) throw new Error('The native encoder is not accepting frames')
  guardStream(stream)
  if (stream.write(buffer)) return
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.off('drain', onDrain)
      stream.off('finish', onFinish)
      stream.off('close', onClose)
      stream.off('error', onError)
    }
    const settle = (callback, value) => {
      cleanup()
      callback(value)
    }
    const onDrain = () => settle(resolve)
    const onFinish = () => settle(resolve)
    const onClose = () => settle(reject, new Error('The native encoder input closed'))
    const onError = (error) => settle(reject, error)
    stream.once('drain', onDrain)
    stream.once('finish', onFinish)
    stream.once('close', onClose)
    stream.once('error', onError)
  })
}

export async function writeToChildStdin(child, buffer) {
  return writeToStream(child?.stdin, buffer)
}
