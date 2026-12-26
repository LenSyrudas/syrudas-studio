const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('syrudasNative', {
  getInfo: () => ipcRenderer.invoke('syrudas:engine-info'),
  start: (config) => ipcRenderer.invoke('syrudas:engine-start', config),
  sendChunk: (chunk, session) => ipcRenderer.invoke('syrudas:engine-chunk', session, chunk),
  sendVodChunk: (chunk, session) => ipcRenderer.invoke('syrudas:engine-vod-chunk', session, chunk),
  stop: (session) => ipcRenderer.invoke('syrudas:engine-stop', session),
  reconnectDestination: (id, session) => ipcRenderer.invoke('syrudas:engine-reconnect', id, session),
  startVertical: (config) => ipcRenderer.invoke('syrudas:vertical-start', config),
  sendVerticalChunk: (chunk) => ipcRenderer.invoke('syrudas:vertical-chunk', chunk),
  stopVertical: () => ipcRenderer.invoke('syrudas:vertical-stop'),
  reconnectVerticalDestination: (id) => ipcRenderer.invoke('syrudas:vertical-reconnect', id),
  onVerticalStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:vertical-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:vertical-status', wrapped)
  },
  chooseRecordingFile: (options) => ipcRenderer.invoke('syrudas:recording-choose', options),
  getRecordingFolder: () => ipcRenderer.invoke('syrudas:recording-folder-get'),
  setRecordingFolder: () => ipcRenderer.invoke('syrudas:recording-folder-set'),
  startRecording: (config) => ipcRenderer.invoke('syrudas:recording-start', config),
  sendRecordingChunk: (chunk) => ipcRenderer.invoke('syrudas:recording-chunk', chunk),
  sendRecordingVodChunk: (chunk) => ipcRenderer.invoke('syrudas:recording-vod-chunk', chunk),
  stopRecording: () => ipcRenderer.invoke('syrudas:recording-stop'),
  revealRecording: (path) => ipcRenderer.invoke('syrudas:recording-reveal', path),
  saveReplay: (chunk, durationSeconds) => ipcRenderer.invoke('syrudas:replay-save', chunk, durationSeconds),
  connectTwitch: (config) => ipcRenderer.invoke('syrudas:twitch-connect', config),
  disconnectTwitch: () => ipcRenderer.invoke('syrudas:twitch-disconnect'),
  connectYoutube: (config) => ipcRenderer.invoke('syrudas:youtube-connect', config),
  disconnectYoutube: () => ipcRenderer.invoke('syrudas:youtube-disconnect'),
  connectTwitchAlerts: (config) => ipcRenderer.invoke('syrudas:twitch-alerts-connect', config),
  disconnectTwitchAlerts: () => ipcRenderer.invoke('syrudas:twitch-alerts-disconnect'),
  onAlertStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:alert-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:alert-status', wrapped)
  },
  updateTwitchChannel: (config) => ipcRenderer.invoke('syrudas:twitch-update-channel', config),
  onPlatformStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:platform-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:platform-status', wrapped)
  },
  onChatMessage: (listener) => {
    const wrapped = (_event, message) => listener(message)
    ipcRenderer.on('syrudas:chat-message', wrapped)
    return () => ipcRenderer.removeListener('syrudas:chat-message', wrapped)
  },
  onChatAlert: (listener) => {
    const wrapped = (_event, message) => listener(message)
    ipcRenderer.on('syrudas:chat-alert', wrapped)
    return () => ipcRenderer.removeListener('syrudas:chat-alert', wrapped)
  },
  openBrowserSource: (config) => ipcRenderer.invoke('syrudas:browser-open', config),
  closeBrowserSource: (id) => ipcRenderer.invoke('syrudas:browser-close', id),
  onBrowserFrame: (listener) => {
    const wrapped = (_event, frame) => listener(frame)
    ipcRenderer.on('syrudas:browser-frame', wrapped)
    return () => ipcRenderer.removeListener('syrudas:browser-frame', wrapped)
  },
  onBrowserError: (listener) => {
    const wrapped = (_event, error) => listener(error)
    ipcRenderer.on('syrudas:browser-error', wrapped)
    return () => ipcRenderer.removeListener('syrudas:browser-error', wrapped)
  },
  exportProject: (content) => ipcRenderer.invoke('syrudas:project-export', content),
  importProject: () => ipcRenderer.invoke('syrudas:project-import'),
  startRemote: () => ipcRenderer.invoke('syrudas:remote-start'),
  stopRemote: () => ipcRenderer.invoke('syrudas:remote-stop'),
  sendRemoteEvent: (type, data) => ipcRenderer.send('syrudas:remote-event', { type, data }),
  copyText: (value) => ipcRenderer.invoke('syrudas:clipboard-write', value),
  openExternal: (url) => ipcRenderer.invoke('syrudas:open-external', url),
  onRemoteCommand: (listener) => {
    const wrapped = (_event, command) => listener(command, (result) => ipcRenderer.send('syrudas:remote-response', { id: command.id, result }))
    ipcRenderer.on('syrudas:remote-command', wrapped)
    return () => ipcRenderer.removeListener('syrudas:remote-command', wrapped)
  },
  getCaptureSources: () => ipcRenderer.invoke('syrudas:capture-sources'),
  selectCaptureSource: (id) => ipcRenderer.invoke('syrudas:capture-select', id),
  updateHotkeys: (config) => ipcRenderer.invoke('syrudas:hotkeys-update', config),
  onHotkey: (listener) => {
    const wrapped = (_event, action) => listener(action)
    ipcRenderer.on('syrudas:hotkey', wrapped)
    return () => ipcRenderer.removeListener('syrudas:hotkey', wrapped)
  },
  onStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:engine-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:engine-status', wrapped)
  },
  onRecordingStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:recording-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:recording-status', wrapped)
  },
  gameCaptureAvailable: () => ipcRenderer.invoke('syrudas:gamecap-available'),
  startGameCapture: (config) => ipcRenderer.invoke('syrudas:gamecap-start', config),
  stopGameCapture: (id) => ipcRenderer.invoke('syrudas:gamecap-stop', id),
  onGameCaptureStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:gamecap-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:gamecap-status', wrapped)
  },
  onGameFrame: (listener) => {
    const wrapped = (_event, frame) => listener(frame)
    ipcRenderer.on('syrudas:gamecap-frame', wrapped)
    return () => ipcRenderer.removeListener('syrudas:gamecap-frame', wrapped)
  },
  appAudioAvailable: () => ipcRenderer.invoke('syrudas:appaudio-available'),
  listAppAudioSessions: () => ipcRenderer.invoke('syrudas:appaudio-list'),
  startAppAudio: (config) => ipcRenderer.invoke('syrudas:appaudio-start', config),
  stopAppAudio: (id) => ipcRenderer.invoke('syrudas:appaudio-stop', id),
  onAppAudioStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:appaudio-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:appaudio-status', wrapped)
  },
  onAppAudioPcm: (listener) => {
    const wrapped = (_event, packet) => listener(packet)
    ipcRenderer.on('syrudas:appaudio-pcm', wrapped)
    return () => ipcRenderer.removeListener('syrudas:appaudio-pcm', wrapped)
  },
  virtualCameraAvailable: () => ipcRenderer.invoke('syrudas:vcam-available'),
  virtualCameraInstalled: () => ipcRenderer.invoke('syrudas:vcam-installed'),
  installVirtualCamera: () => ipcRenderer.invoke('syrudas:vcam-install'),
  uninstallVirtualCamera: () => ipcRenderer.invoke('syrudas:vcam-uninstall'),
  startVirtualCamera: (config) => ipcRenderer.invoke('syrudas:vcam-start', config),
  stopVirtualCamera: () => ipcRenderer.invoke('syrudas:vcam-stop'),
  sendVirtualCameraFrame: (frame) => ipcRenderer.send('syrudas:vcam-frame', frame),
  onVirtualCameraStatus: (listener) => {
    const wrapped = (_event, status) => listener(status)
    ipcRenderer.on('syrudas:vcam-status', wrapped)
    return () => ipcRenderer.removeListener('syrudas:vcam-status', wrapped)
  },
  diagLog: (entry) => ipcRenderer.send('syrudas:diag', entry),
})
