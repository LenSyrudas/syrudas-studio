// Backpressure must not keep a capture session alive after its input closes.
export async function writeToStream(stream, buffer) {
  if (!stream || stream.destroyed || !stream.writable) throw new Error('The native encoder is not accepting frames')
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
