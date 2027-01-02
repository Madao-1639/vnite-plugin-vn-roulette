'use strict'

const path = require('path')

function requireFresh(relPath) {
  const resolved = require.resolve(relPath)
  delete require.cache[resolved]
  return require(resolved)
}

const { buildLibraryData } = requireFresh('./library')
const {
  buildMountHostUiScript,
  buildUnmountHostUiScript
} = requireFresh('./native-host')
const {
  buildOpenOverlayScript,
  buildCloseOverlayScript,
  buildUnmountOverlayScript
} = requireFresh('./overlay-host')

const IPC_GET_LIBRARY = 'vn-roulette:get-library'
const IPC_GET_COVER = 'vn-roulette:get-cover'
const IPC_LAUNCH_GAME = 'vn-roulette:launch-game'
const IPC_OPEN_EXTERNAL = 'vn-roulette:open-external'
const IPC_OPEN_WINDOW = 'vn-roulette:open-window'
const IPC_CLOSE_WINDOW = 'vn-roulette:close-window'

let pluginApi = null
let registeredHotkey = ''
let pollTimer = null
let titlebarEntryEnabled = true
let windowCreatedHandler = null
const attachedWebContents = new Map()
const coverCache = new Map()

function getElectron() {
  return require('electron')
}

function normalizeHotkey(hk) {
  return String(hk || '').trim()
}

function getMainWindows() {
  const { BrowserWindow } = getElectron()
  return BrowserWindow.getAllWindows().filter((win) => win && !win.isDestroyed())
}

function pickPrimaryWindow() {
  const wins = getMainWindows()
  if (!wins.length) return null
  return wins.find((w) => w.isFocused && w.isFocused()) || wins[0]
}

async function openRouletteOverlay() {
  const win = pickPrimaryWindow()
  if (!win) {
    console.warn('[VN-Roulette] No Vnite main window found for overlay')
    return false
  }
  const wc = win.webContents
  if (!wc || wc.isDestroyed()) return false

  if (win.isMinimized && win.isMinimized()) win.restore()
  if (win.show) win.show()
  if (win.focus) win.focus()

  const script = buildOpenOverlayScript({
    htmlPath: path.join(__dirname, 'ui.html'),
    ipcChannels: {
      getLibrary: IPC_GET_LIBRARY,
      getCover: IPC_GET_COVER,
      launchGame: IPC_LAUNCH_GAME,
      openExternal: IPC_OPEN_EXTERNAL
    }
  })

  try {
    await wc.executeJavaScript(script, true)
    return true
  } catch (err) {
    console.error('[VN-Roulette] Failed to open overlay:', err)
    return false
  }
}

function closeRouletteOverlay() {
  const script = buildCloseOverlayScript()
  for (const win of getMainWindows()) {
    const wc = win.webContents
    if (!wc || wc.isDestroyed()) continue
    wc.executeJavaScript(script, true).catch(() => {})
  }
}

function updateHotkey(nextHotkey) {
  const { globalShortcut } = getElectron()
  const clean = normalizeHotkey(nextHotkey)
  if (clean === registeredHotkey) return

  if (registeredHotkey) {
    try {
      globalShortcut.unregister(registeredHotkey)
    } catch {
      // ignore
    }
    registeredHotkey = ''
  }

  if (clean) {
    try {
      const ok = globalShortcut.register(clean, () => {
        void openRouletteOverlay()
      })
      if (ok) {
        registeredHotkey = clean
        console.log(`[VN-Roulette] Registered hotkey: ${clean}`)
      } else {
        console.warn(`[VN-Roulette] Hotkey already in use or invalid: ${clean}`)
      }
    } catch (err) {
      console.warn(`[VN-Roulette] Failed to register hotkey ${clean}:`, err.message)
    }
  }
}

function buildMountTitlebarEntryScript(show = true) {
  return buildMountHostUiScript({
    ipcOpenChannel: IPC_OPEN_WINDOW,
    showTitlebarEntry: Boolean(show),
    entryTitle: '打开「随机开坑 / VN Roulette」（原生弹层）',
    settingsButtonText: '打开随机开坑'
  })
}

function buildUnmountTitlebarEntryScript() {
  return buildUnmountHostUiScript()
}

function applyHostUiToWebContents(wc, mounted, showTitlebar) {
  if (!wc || wc.isDestroyed()) return
  const script = mounted ? buildMountTitlebarEntryScript(showTitlebar) : buildUnmountTitlebarEntryScript()
  wc.executeJavaScript(script).catch(() => {
    // ignore transient navigation or teardown errors
  })
}

function attachMainWindow(win) {
  if (!win || win.isDestroyed()) return
  const wc = win.webContents
  if (!wc || wc.isDestroyed()) return

  if (!attachedWebContents.has(wc)) {
    const onDidFinishLoad = () => {
      applyHostUiToWebContents(wc, true, titlebarEntryEnabled)
    }
    const onDestroyed = () => {
      attachedWebContents.delete(wc)
    }
    wc.on('did-finish-load', onDidFinishLoad)
    wc.once('destroyed', onDestroyed)
    attachedWebContents.set(wc, { onDidFinishLoad, onDestroyed })
  }

  if (!wc.isLoading()) {
    applyHostUiToWebContents(wc, true, titlebarEntryEnabled)
  }
}

function syncTitlebarEntry(enabled) {
  titlebarEntryEnabled = Boolean(enabled)
  for (const win of getMainWindows()) {
    attachMainWindow(win)
  }
}

function setupTitlebarEntryLifecycle() {
  const { app } = getElectron()
  if (!windowCreatedHandler && app && typeof app.on === 'function') {
    windowCreatedHandler = (_event, win) => {
      attachMainWindow(win)
    }
    app.on('browser-window-created', windowCreatedHandler)
  }
  for (const win of getMainWindows()) {
    attachMainWindow(win)
  }
}

function teardownTitlebarEntryLifecycle() {
  try {
    const { app } = getElectron()
    if (windowCreatedHandler && app && typeof app.off === 'function') {
      app.off('browser-window-created', windowCreatedHandler)
    }
  } catch {
    // ignore
  }
  windowCreatedHandler = null

  const unmountOverlayScript = buildUnmountOverlayScript()
  for (const [wc, handlers] of attachedWebContents.entries()) {
    try {
      if (wc && !wc.isDestroyed()) {
        wc.off('did-finish-load', handlers.onDidFinishLoad)
        wc.off('destroyed', handlers.onDestroyed)
        wc.executeJavaScript(unmountOverlayScript).catch(() => {})
        applyHostUiToWebContents(wc, false, false)
      }
    } catch {
      // ignore
    }
  }
  attachedWebContents.clear()
}

function registerIpc() {
  const { ipcMain, shell } = getElectron()
  ipcMain.removeHandler(IPC_GET_LIBRARY)
  ipcMain.removeHandler(IPC_GET_COVER)
  ipcMain.removeHandler(IPC_LAUNCH_GAME)
  ipcMain.removeHandler(IPC_OPEN_EXTERNAL)
  ipcMain.removeHandler(IPC_OPEN_WINDOW)
  ipcMain.removeHandler(IPC_CLOSE_WINDOW)

  ipcMain.handle(IPC_GET_LIBRARY, async () => {
    if (!pluginApi) return buildLibraryData({}, {})
    coverCache.clear()
    const [games, collections] = await Promise.all([
      pluginApi.GameDB.getAllGames(),
      pluginApi.GameDB.getAllCollections()
    ])
    return buildLibraryData(games, collections)
  })

  ipcMain.handle(IPC_GET_COVER, async (_evt, gameId) => {
    const cleanId = String(gameId || '').trim()
    if (!cleanId || !pluginApi) return ''
    if (coverCache.has(cleanId)) return coverCache.get(cleanId)
    try {
      const buf = await pluginApi.GameDB.getGameImage(cleanId, 'cover', 'buffer')
      const dataUrl = buf && buf.length > 0 ? `data:image/webp;base64,${buf.toString('base64')}` : ''
      if (coverCache.size > 200) coverCache.clear()
      coverCache.set(cleanId, dataUrl)
      return dataUrl
    } catch {
      return ''
    }
  })

  ipcMain.handle(IPC_LAUNCH_GAME, async (_evt, gameId) => {
    const cleanId = String(gameId || '').trim()
    if (!cleanId) return false
    await shell.openExternal(`vnite://rungameid/${encodeURIComponent(cleanId)}`)
    return true
  })

  ipcMain.handle(IPC_OPEN_EXTERNAL, async (_evt, rawUrl) => {
    const url = String(rawUrl || '')
    if (/^https:\/\/(bgm\.tv|vndb\.org)\//i.test(url)) {
      await shell.openExternal(url)
      return true
    }
    return false
  })

  ipcMain.handle(IPC_OPEN_WINDOW, async () => {
    return openRouletteOverlay()
  })

  ipcMain.handle(IPC_CLOSE_WINDOW, () => {
    closeRouletteOverlay()
  })
}

function unregisterIpc() {
  try {
    const { ipcMain } = getElectron()
    ipcMain.removeHandler(IPC_GET_LIBRARY)
    ipcMain.removeHandler(IPC_GET_COVER)
    ipcMain.removeHandler(IPC_LAUNCH_GAME)
    ipcMain.removeHandler(IPC_OPEN_EXTERNAL)
    ipcMain.removeHandler(IPC_OPEN_WINDOW)
    ipcMain.removeHandler(IPC_CLOSE_WINDOW)
  } catch {
    // ignore
  }
}

async function pollConfig() {
  if (!pluginApi) return
  try {
    const hotkey = await pluginApi.PluginDB.getValue('hotkey', '')
    updateHotkey(hotkey)

    const showTitlebarEntry = Boolean(await pluginApi.PluginDB.getValue('showTitlebarEntry', true))
    if (showTitlebarEntry !== titlebarEntryEnabled) {
      syncTitlebarEntry(showTitlebarEntry)
    }

    const openNow = Boolean(await pluginApi.PluginDB.getValue('openNow', false))
    if (openNow) {
      await pluginApi.PluginDB.setValue('openNow', false)
      setTimeout(() => {
        void openRouletteOverlay()
      }, 200)
    }
  } catch {
    // ignore transient db read errors
  }
}

module.exports = {
  buildMountTitlebarEntryScript,
  buildUnmountTitlebarEntryScript,

  async activate(api) {
    pluginApi = api
    console.log('[VN-Roulette] Activating plugin (Route B Overlay)...')
    registerIpc()

    const hotkey = await api.PluginDB.getValue('hotkey', '')
    updateHotkey(hotkey)

    const showTitlebarEntry = Boolean(await api.PluginDB.getValue('showTitlebarEntry', true))
    titlebarEntryEnabled = showTitlebarEntry
    setupTitlebarEntryLifecycle()

    pollTimer = setInterval(pollConfig, 1500)
    console.log('[VN-Roulette] Activated (Route B Overlay).')
  },

  async deactivate() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    teardownTitlebarEntryLifecycle()
    if (registeredHotkey) {
      try {
        getElectron().globalShortcut.unregister(registeredHotkey)
      } catch {
        // ignore
      }
      registeredHotkey = ''
    }
    coverCache.clear()
    unregisterIpc()
    pluginApi = null
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(__dirname + path.sep)) {
        delete require.cache[key]
      }
    }
    console.log('[VN-Roulette] Deactivated.')
  }
}
