/**
 * Guided interface tour — step content and pure placement geometry.
 *
 * Steps point at live UI regions marked with `data-tour="<target>"` in
 * App.tsx / AudioMixer.tsx. Steps whose target is not mounted (for example
 * a panel that is currently hidden) are skipped at runtime by the
 * GuidedTour component; `target: null` renders a centered card.
 */

export interface TourStep {
  id: string
  /** data-tour value to spotlight, or null for a centered card. */
  target: string | null
  title: string
  body: string
  /** Preferred tooltip side relative to the spotlight. */
  placement?: 'top' | 'bottom' | 'left' | 'right'
}

export interface TourRect {
  top: number
  left: number
  width: number
  height: number
}

export interface TourSize {
  width: number
  height: number
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    target: null,
    title: 'Welcome to Syrudas',
    body: 'This 60-second tour points at the real controls and tells you what each one does. Nothing changes while you look around — leave any time with Esc.',
  },
  {
    id: 'topbar',
    target: 'topbar',
    placement: 'bottom',
    title: 'Your control strip',
    body: 'Project name (auto-saved), undo/redo, Quick setup, Record, Virtual cam, and the big one — Multistream, which sends you live.',
  },
  {
    id: 'main-nav',
    target: 'main-nav',
    placement: 'bottom',
    title: 'Studio and Recordings',
    body: 'Studio is the live control room. Recordings is your local library of finished program recordings, ready to download.',
  },
  {
    id: 'left-panel',
    target: 'left-panel',
    placement: 'right',
    title: 'Scenes and Sources',
    body: 'Scenes are the layouts you switch between ("Starting soon", "Main broadcast"…). Sources are your devices and media. Double-click anything to rename it; hover a row for duplicate, reorder, and delete.',
  },
  {
    id: 'quick-add',
    target: 'quick-add',
    placement: 'right',
    title: 'Add layers in one click',
    body: 'Camera, capture, text, image, and more. Everything you add becomes a layer in the active scene — and layers are what your viewers see.',
  },
  {
    id: 'stage',
    target: 'stage',
    placement: 'top',
    title: 'The program canvas',
    body: 'This is exactly what your audience gets. Drag layers to move them, pull a corner to resize, right-click for more. Turn on Studio Mode above when you want a private preview before anything goes to program.',
  },
  {
    id: 'workspace-toolbar',
    target: 'workspace-toolbar',
    placement: 'bottom',
    title: 'Two independent canvases',
    body: 'The 16:9 and 9:16 tracks have their own scenes, so a horizontal stream and a vertical Shorts/TikTok output can run from the same project.',
  },
  {
    id: 'transition-bar',
    target: 'transition-bar',
    placement: 'top',
    title: 'Transitions',
    body: 'Cut or fade between scenes. In Studio Mode you prepare a scene in preview, then hit Transition to send it to program.',
  },
  {
    id: 'mixer',
    target: 'mixer',
    placement: 'top',
    title: 'Audio mixer',
    body: 'Every mic, capture, and app-audio source gets a channel with volume, mute, and monitoring. Watch the meters while you talk.',
  },
  {
    id: 'right-tabs',
    target: 'right-tabs',
    placement: 'left',
    title: 'The deep settings live here',
    body: 'Design (selected layer styling), Encoder (video settings — usually leave on auto), Record, Platform (chat, alerts, titles), Outputs (multistream destinations), and Rules (automation like "switch scenes when I go live").',
  },
  {
    id: 'multi-button',
    target: 'multi-button',
    placement: 'bottom',
    title: 'Going live',
    body: 'Multistream opens a preflight check, then sends your program to every enabled platform at once. Each destination runs independently — one dropping never affects the others.',
  },
  {
    id: 'done',
    target: null,
    title: "That's the tour",
    body: 'Run ✦ Quick setup any time to configure camera, mic, and platform with safe defaults. The ? button shows shortcuts. You are ready to build your first scene.',
  },
]

/** Pad a target rect and clamp the result inside the viewport. */
export function spotlightRect(rect: TourRect, pad: number, viewport: TourSize): TourRect {
  const top = Math.max(0, rect.top - pad)
  const left = Math.max(0, rect.left - pad)
  const right = Math.min(viewport.width, rect.left + rect.width + pad)
  const bottom = Math.min(viewport.height, rect.top + rect.height + pad)
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/**
 * Position the tooltip near the spotlight. Tries the preferred side first,
 * then the opposite side, then the remaining sides; falls back to the
 * preferred side clamped into the viewport when nothing fits cleanly.
 */
export function placeTooltip(
  target: TourRect,
  tip: TourSize,
  viewport: TourSize,
  preferred: 'top' | 'bottom' | 'left' | 'right' = 'bottom',
  gap = 14,
  margin = 12,
): { top: number; left: number; placement: 'top' | 'bottom' | 'left' | 'right' } {
  const centeredX = clamp(target.left + target.width / 2 - tip.width / 2, margin, viewport.width - margin - tip.width)
  const centeredY = clamp(target.top + target.height / 2 - tip.height / 2, margin, viewport.height - margin - tip.height)

  const candidates: Record<'top' | 'bottom' | 'left' | 'right', { top: number; left: number; fits: boolean }> = {
    bottom: {
      top: target.top + target.height + gap,
      left: centeredX,
      fits: target.top + target.height + gap + tip.height <= viewport.height - margin,
    },
    top: {
      top: target.top - tip.height - gap,
      left: centeredX,
      fits: target.top - tip.height - gap >= margin,
    },
    right: {
      top: centeredY,
      left: target.left + target.width + gap,
      fits: target.left + target.width + gap + tip.width <= viewport.width - margin,
    },
    left: {
      top: centeredY,
      left: target.left - tip.width - gap,
      fits: target.left - tip.width - gap >= margin,
    },
  }

  const opposite: Record<string, 'top' | 'bottom' | 'left' | 'right'> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }
  const order: Array<'top' | 'bottom' | 'left' | 'right'> = [preferred, opposite[preferred], ...(['top', 'bottom', 'left', 'right'] as const).filter((side) => side !== preferred && side !== opposite[preferred])]
  const placement = order.find((side) => candidates[side].fits) ?? preferred
  const chosen = candidates[placement]
  return {
    placement,
    top: clamp(chosen.top, margin, viewport.height - margin - tip.height),
    left: clamp(chosen.left, margin, viewport.width - margin - tip.width),
  }
}
