import type { Scene, StudioLayer } from './types/studio'

/**
 * Theme packs: complete, coordinated scene collections (main / starting /
 * chatting) generated from a palette. Applying a pack replaces the scene
 * collection in one undoable step — like installing an overlay package in
 * Streamlabs. Content layers (chat, camera, alerts) keep their wiring:
 * they reference the default camera-1 source and the live chat feed.
 */
export interface ThemePalette {
  /** Main scene background. */
  background: string
  /** Secondary scene background (starting / chatting). */
  backgroundAlt: string
  /** Panel fill for chat, alert, and camera frames. */
  panel: string
  /** Primary text. */
  text: string
  /** Accent: kickers, rules, highlights. */
  accent: string
  /** Subtext / supporting copy. */
  muted: string
  /** Broadcast bug text. */
  brand: string
}

export interface ThemePack {
  id: string
  name: string
  description: string
  palette: ThemePalette
  scenes: Scene[]
}

const base = {
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
}

function buildScenes(p: ThemePalette): Scene[] {
  const mainLayers: StudioLayer[] = [
    { ...base, id: 'brand', name: 'Broadcast bug', type: 'text', x: 72, y: 58, width: 420, height: 74, text: 'SYRUDAS  /  LIVE', subtext: 'COMMUNITY NIGHT', fontSize: 30, textColor: p.brand, align: 'left' },
    { ...base, id: 'title', name: 'Headline', type: 'text', x: 78, y: 750, width: 1070, height: 230, text: 'THE NEXT ROUND\nSTARTS HERE.', subtext: 'RANKED • VIEWER GAMES • OPEN LOBBY', fontSize: 78, textColor: p.text, align: 'left' },
    { ...base, id: 'camera', name: 'Camera frame', type: 'camera', sourceId: 'camera-1', x: 1410, y: 686, width: 410, height: 278, backgroundColor: p.panel },
    { ...base, id: 'chat', name: 'Community chat', type: 'chat', x: 1490, y: 110, width: 330, height: 420, opacity: 0.96, backgroundColor: p.panel, textColor: p.text },
    { ...base, id: 'accent', name: 'Accent rule', type: 'shape', x: 78, y: 710, width: 168, height: 8, backgroundColor: p.accent },
    { ...base, id: 'alerts', name: 'Live alerts', type: 'alert', x: 660, y: 80, width: 600, height: 170, backgroundColor: p.panel },
  ]
  const startingLayers: StudioLayer[] = [
    { ...base, id: 'start-kicker', name: 'Kicker', type: 'text', x: 610, y: 252, width: 700, height: 70, text: 'THE STREAM BEGINS IN', fontSize: 27, textColor: p.accent, align: 'center' },
    { ...base, id: 'start-timer', name: 'Countdown', type: 'timer', x: 510, y: 355, width: 900, height: 210, text: '05:00', fontSize: 174, textColor: p.text, align: 'center' },
    { ...base, id: 'start-title', name: 'Welcome message', type: 'text', x: 410, y: 650, width: 1100, height: 150, text: 'Make yourself at home.', subtext: 'MUSIC ON • CHAT OPEN • GOOD VIBES', fontSize: 54, textColor: p.text, align: 'center' },
    { ...base, id: 'start-accent', name: 'Accent rule', type: 'shape', x: 860, y: 240, width: 200, height: 6, backgroundColor: p.accent },
  ]
  const chattingLayers: StudioLayer[] = [
    { ...base, id: 'chat-camera', name: 'Main camera', type: 'camera', sourceId: 'camera-1', x: 90, y: 90, width: 1190, height: 850, backgroundColor: p.panel },
    { ...base, id: 'chat-heading', name: 'Conversation title', type: 'text', x: 1360, y: 120, width: 450, height: 200, text: 'LET’S\nCATCH UP.', subtext: 'ASK ME ANYTHING', fontSize: 70, textColor: p.text, align: 'left' },
    { ...base, id: 'chat-box', name: 'Live chat', type: 'chat', x: 1360, y: 380, width: 450, height: 500, opacity: 0.96, backgroundColor: p.panel, textColor: p.text },
    { ...base, id: 'chat-accent', name: 'Accent rule', type: 'shape', x: 1360, y: 90, width: 140, height: 6, backgroundColor: p.accent },
  ]
  return [
    { id: 'main', name: 'Main broadcast', background: p.background, layers: mainLayers },
    { id: 'starting', name: 'Starting soon', background: p.backgroundAlt, layers: startingLayers },
    { id: 'chatting', name: 'Just chatting', background: p.backgroundAlt, layers: chattingLayers },
  ]
}

function pack(id: string, name: string, description: string, palette: ThemePalette): ThemePack {
  return { id, name, description, palette, scenes: buildScenes(palette) }
}

export const themePacks: ThemePack[] = [
  pack('original', 'Syrudas Original', 'The signature look — near-black stages with the lime accent.', {
    background: '#090d12', backgroundAlt: '#111a17', panel: '#10151c',
    text: '#f4f5f2', accent: '#d9ff63', muted: '#859188', brand: '#efffa8',
  }),
  pack('midnight-neon', 'Midnight Neon', 'Deep navy with an electric cyan accent — clean and technical.', {
    background: '#050914', backgroundAlt: '#081020', panel: '#0b1220',
    text: '#eef4ff', accent: '#58e6ff', muted: '#7f93b8', brand: '#a8ecff',
  }),
  pack('crimson-arena', 'Crimson Arena', 'High-energy esports red on warm charcoal.', {
    background: '#120607', backgroundAlt: '#1a0a0b', panel: '#1c0e10',
    text: '#fbf0ef', accent: '#ff4646', muted: '#b08a8a', brand: '#ffb3a8',
  }),
  pack('daylight', 'Daylight', 'Bright, low-glare stages for daytime and IRL streams.', {
    background: '#e8eae2', backgroundAlt: '#dfe3d8', panel: '#20261f',
    text: '#14171a', accent: '#d96b1f', muted: '#6b7268', brand: '#1a1d20',
  }),
  pack('synthwave', 'Synthwave', 'Retro purple with a hot pink accent — made for music and variety.', {
    background: '#160b26', backgroundAlt: '#1e0f33', panel: '#1d1030',
    text: '#f9f4ff', accent: '#ff71ce', muted: '#a58fd6', brand: '#ffd6f2',
  }),
]
