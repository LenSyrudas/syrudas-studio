/**
 * An offscreen copy of a canvas at a target size.
 *
 * The program canvas feeds the stream, the recorder, the replay buffer and
 * the virtual camera at once — resizing it under a running captureStream
 * changes the frame size mid-encode (black flashes, broken output). Capture
 * paths that need a different resolution draw into their own mirror instead.
 */
export interface CanvasMirror {
  canvas: HTMLCanvasElement
  stop: () => void
}

export function mirrorCanvas(source: HTMLCanvasElement, width: number, height: number): CanvasMirror {
  // Headless/unit-test environments have no DOM: fall back to the source.
  if (typeof document === 'undefined') return { canvas: source, stop: () => {} }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  let frame = 0
  if (!context) return { canvas, stop: () => {} }
  const draw = () => {
    context.drawImage(source, 0, 0, width, height)
    frame = window.requestAnimationFrame(draw)
  }
  draw()
  return { canvas, stop: () => window.cancelAnimationFrame(frame) }
}