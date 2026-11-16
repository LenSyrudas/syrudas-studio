import type { Destination, EncoderSettings, Scene } from './types/studio'

const backgroundImage = './broadcast-arena.jpg'

export const defaultScenes: Scene[] = [
  {
    id: 'main',
    name: 'Main broadcast',
    background: '#090d12',
    backgroundImage,
    layers: [
      {
        id: 'brand', name: 'Broadcast bug', type: 'text', x: 72, y: 58, width: 420, height: 74,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'SYRUDAS  /  LIVE', subtext: 'COMMUNITY NIGHT',
        fontSize: 30, textColor: '#efffa8', align: 'left',
      },
      {
        id: 'title', name: 'Headline', type: 'text', x: 78, y: 750, width: 1070, height: 230,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'THE NEXT ROUND\nSTARTS HERE.', subtext: 'RANKED • VIEWER GAMES • OPEN LOBBY',
        fontSize: 78, textColor: '#f4f5f2', align: 'left',
      },
      {
        id: 'camera', name: 'Camera frame', type: 'camera', sourceId: 'camera-1', x: 1410, y: 686, width: 410, height: 278,
        rotation: 0, opacity: 1, visible: true, locked: false, backgroundColor: '#111820',
      },
      {
        id: 'chat', name: 'Community chat', type: 'chat', x: 1490, y: 110, width: 330, height: 420,
        rotation: 0, opacity: 0.96, visible: true, locked: false, backgroundColor: '#10151c', textColor: '#f4f5f2',
      },
      {
        id: 'accent', name: 'Accent rule', type: 'shape', x: 78, y: 710, width: 168, height: 8,
        rotation: 0, opacity: 1, visible: true, locked: false, backgroundColor: '#d9ff63',
      },
    ],
  },
  {
    id: 'starting',
    name: 'Starting soon',
    background: '#111a17',
    layers: [
      {
        id: 'start-kicker', name: 'Kicker', type: 'text', x: 610, y: 252, width: 700, height: 70,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'THE STREAM BEGINS IN', fontSize: 27,
        textColor: '#d9ff63', align: 'center',
      },
      {
        id: 'start-timer', name: 'Countdown', type: 'timer', x: 510, y: 355, width: 900, height: 210,
        rotation: 0, opacity: 1, visible: true, locked: false, text: '05:00', fontSize: 174,
        textColor: '#f4f5f2', align: 'center',
      },
      {
        id: 'start-title', name: 'Welcome message', type: 'text', x: 410, y: 650, width: 1100, height: 150,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'Make yourself at home.', subtext: 'MUSIC ON • CHAT OPEN • GOOD VIBES',
        fontSize: 54, textColor: '#f4f5f2', align: 'center',
      },
    ],
  },
  {
    id: 'chatting',
    name: 'Just chatting',
    background: '#151713',
    backgroundImage,
    layers: [
      {
        id: 'chat-camera', name: 'Main camera', type: 'camera', sourceId: 'camera-1', x: 90, y: 90, width: 1190, height: 850,
        rotation: 0, opacity: 1, visible: true, locked: false, backgroundColor: '#111820',
      },
      {
        id: 'chat-heading', name: 'Conversation title', type: 'text', x: 1360, y: 120, width: 450, height: 200,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'LET’S\nCATCH UP.', subtext: 'ASK ME ANYTHING',
        fontSize: 70, textColor: '#f4f5f2', align: 'left',
      },
      {
        id: 'chat-box', name: 'Live chat', type: 'chat', x: 1360, y: 380, width: 450, height: 500,
        rotation: 0, opacity: 0.96, visible: true, locked: false, backgroundColor: '#10151c', textColor: '#f4f5f2',
      },
    ],
  },
]

export const defaultEncoder: EncoderSettings = {
  resolution: '1920x1080',
  fps: 60,
  codec: 'AV1',
  bitrate: 18,
  audioBitrate: 320,
  keyframeInterval: 2,
  rateControl: 'CBR',
  videoEncoder: 'auto',
  qualityPreset: 'quality',
}

export const defaultDestinations: Destination[] = [
  { id: 'youtube', name: 'YouTube', handle: 'Primary channel', color: '#ff5d57', enabled: true, serverUrl: 'rtmp://a.rtmp.youtube.com/live2' },
  { id: 'twitch', name: 'Twitch', handle: 'Main channel', color: '#b69aff', enabled: true, serverUrl: 'rtmp://live.twitch.tv/app' },
  { id: 'kick', name: 'Kick', handle: 'Creator channel', color: '#79ef9b', enabled: false, serverUrl: 'rtmp://fa723fc1b171.global-contribute.live-video.net/app' },
  { id: 'tiktok', name: 'TikTok LIVE', handle: 'Live studio', color: '#71dfe5', enabled: false, serverUrl: 'rtmp://push.tiktokv.com/live', canvas: 'vertical' },
  { id: 'facebook', name: 'Facebook', handle: 'Page or profile', color: '#6ea8ff', enabled: false, serverUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/' },
  // These platforms issue a per-account or per-event ingest URL in their own
  // dashboard — paste it into the output settings before going live.
  { id: 'linkedin', name: 'LinkedIn Live', handle: 'Set your event URL in settings', color: '#2ea3e8', enabled: false, serverUrl: '' },
  { id: 'x', name: 'X (Twitter)', handle: 'Set your source URL in settings', color: '#e8ecf1', enabled: false, serverUrl: '' },
  { id: 'trovo', name: 'Trovo', handle: 'Set your channel URL in settings', color: '#21d07a', enabled: false, serverUrl: '' },
  { id: 'rumble', name: 'Rumble', handle: 'Set your stream URL in settings', color: '#a8c256', enabled: false, serverUrl: '' },
  { id: 'vimeo', name: 'Vimeo', handle: 'Set your event URL in settings', color: '#37c6f4', enabled: false, serverUrl: '' },
  { id: 'mixcloud', name: 'Mixcloud', handle: 'Set your stream URL in settings', color: '#7b6cff', enabled: false, serverUrl: '' },
]

export const chatMessages = [
  ['mika.exe', 'that transition is clean'],
  ['Juno', 'chat we are so back'],
  ['sable', 'the quality is unreal'],
  ['northstar', 'one more round!'],
]
