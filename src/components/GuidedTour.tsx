import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { TOUR_STEPS, placeTooltip, spotlightRect, type TourRect, type TourStep } from '../tour'

const TIP_WIDTH = 340
const TIP_HEIGHT_EST = 200

interface GuidedTourProps {
  onClose: () => void
}

/**
 * Spotlight walkthrough of the live studio UI. Each step highlights a real
 * region (data-tour targets) with a dimmed backdrop and a small explainer
 * card. Pure geometry lives in ../tour so it stays unit-testable.
 *
 * Mounted conditionally by the parent (`{tourOpen && <GuidedTour/>}`), so the
 * tour always starts at step one and targets are queried fresh on mount.
 * DOM measuring happens in requestAnimationFrame callbacks rather than
 * synchronously in effects, to avoid cascading renders.
 */
export function GuidedTour({ onClose }: GuidedTourProps) {
  const [steps] = useState<TourStep[]>(() =>
    TOUR_STEPS.filter((step) => step.target === null || document.querySelector(`[data-tour="${step.target}"]`)),
  )
  const [stepIndex, setStepIndex] = useState(0)
  const [targetRect, setTargetRect] = useState<TourRect | null>(null)
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }))
  const [tipHeight, setTipHeight] = useState(TIP_HEIGHT_EST)
  const cardRef = useRef<HTMLDivElement | null>(null)

  const step = steps[stepIndex]

  const measure = useCallback(() => {
    setViewport({ width: window.innerWidth, height: window.innerHeight })
    if (!step?.target) { setTargetRect(null); return }
    const el = document.querySelector(`[data-tour="${step.target}"]`)
    if (!el) { setTargetRect(null); return }
    const rect = el.getBoundingClientRect()
    setTargetRect({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })
  }, [step])

  useEffect(() => {
    const frame = requestAnimationFrame(measure)
    window.addEventListener('resize', measure)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', measure) }
  }, [measure])

  // Measure the actual card height after paint so wrapped text is accounted for.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (cardRef.current) setTipHeight(cardRef.current.getBoundingClientRect().height || TIP_HEIGHT_EST)
    })
    return () => cancelAnimationFrame(frame)
  }, [stepIndex])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'ArrowRight') setStepIndex((index) => Math.min(steps.length - 1, index + 1))
      if (event.key === 'ArrowLeft') setStepIndex((index) => Math.max(0, index - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [steps.length, onClose])

  if (!step) return null

  const measured = !step.target || targetRect !== null
  const spot = targetRect ? spotlightRect(targetRect, 8, viewport) : null
  const anchor: TourRect = spot ?? {
    top: viewport.height / 2 - 80,
    left: viewport.width / 2 - TIP_WIDTH / 2,
    width: TIP_WIDTH,
    height: 160,
  }
  const tip = placeTooltip(anchor, { width: TIP_WIDTH, height: tipHeight }, viewport, step.placement ?? 'bottom')
  const isLast = stepIndex === steps.length - 1

  return (
    <div className="tour-overlay" role="dialog" aria-modal="true" aria-label={`Guided tour — ${step.title}`}>
      {spot ? (
        <>
          <div className="tour-dim" style={{ top: 0, left: 0, right: 0, height: spot.top }} />
          <div className="tour-dim" style={{ top: spot.top + spot.height, left: 0, right: 0, bottom: 0 }} />
          <div className="tour-dim" style={{ top: spot.top, left: 0, width: spot.left, height: spot.height }} />
          <div className="tour-dim" style={{ top: spot.top, left: spot.left + spot.width, right: 0, height: spot.height }} />
          <div className="tour-spotlight" style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />
        </>
      ) : (
        <div className="tour-dim tour-dim-full" />
      )}

      <div className="tour-card" ref={cardRef} style={{ top: tip.top, left: tip.left, width: TIP_WIDTH, visibility: measured ? 'visible' : 'hidden' }}>
        <div className="tour-card-head">
          <span className="tour-count">{stepIndex + 1} of {steps.length}</span>
          <button aria-label="Close tour" onClick={onClose}><X size={15} /></button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-nav">
          <button className="secondary-action" onClick={onClose}>Skip tour</button>
          <div className="tour-nav-right">
            {stepIndex > 0 && <button className="secondary-action" onClick={() => setStepIndex((index) => index - 1)}><ChevronLeft size={14} /> Back</button>}
            <button className="primary-action" onClick={() => (isLast ? onClose() : setStepIndex((index) => index + 1))}>
              {isLast ? 'Done' : <>Next <ChevronRight size={14} /></>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
