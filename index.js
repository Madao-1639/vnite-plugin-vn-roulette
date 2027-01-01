'use strict'

const path = require('path')

function requireFresh(relPath) {
  const resolved = require.resolve(relPath)
  delete require.cache[resolved]
  return require(resolved)
}

const { buildLibraryData } = requireFresh('./library')

const IPC_GET_LIBRARY = 'vn-roulette:get-library'
const IPC_GET_COVER = 'vn-roulette:get-cover'
const IPC_LAUNCH_GAME = 'vn-roulette:launch-game'
const IPC_OPEN_EXTERNAL = 'vn-roulette:open-external'
const IPC_CLOSE_WINDOW = 'vn-roulette:close-window'

let pluginApi = null
let rouletteWin = null
let rouletteView = null
let registeredHotkey = ''
let pollTimer = null
const coverCache = new Map()

function getElectron() {
  return require('electron')
}

function normalizeHotkey(hk) {
  return String(hk || '').trim()
}

const ROULETTE_WIN_TITLE = '随机开坑 / VN Roulette'
const ROULETTE_WIN_BOUNDS = { width: 1280, height: 820, minWidth: 760, minHeight: 580 }
const ROULETTE_WEB_PREFERENCES = {
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false
}

function openRouletteWindow() {
  const electron = getElectron()
  const { BrowserWindow, BaseWindow, WebContentsView } = electron

  if (rouletteWin && !rouletteWin.isDestroyed()) {
    if (rouletteWin.isMinimized()) rouletteWin.restore()
    rouletteWin.show()
    rouletteWin.focus()
    return
  }

  const htmlPath = path.join(__dirname, 'ui.html')

  // 用 BaseWindow + WebContentsView 而不是 BrowserWindow：
  // Vnite 的 ipcManager.send 只发给 BrowserWindow.getAllWindows()[0]，新开的窗口排在索引 0，
  // 会让主窗口收不到 db:doc-changed 等 IPC。BaseWindow 不进 BrowserWindow 列表。
  if (typeof BaseWindow === 'function' && typeof WebContentsView === 'function') {
    const win = new BaseWindow({
      ...ROULETTE_WIN_BOUNDS,
      show: false,
      title: ROULETTE_WIN_TITLE,
      backgroundColor: '#171525',
      autoHideMenuBar: true
    })
    if (typeof win.setTitle === 'function') {
      win.setTitle(ROULETTE_WIN_TITLE)
    }
    if (typeof win.removeMenu === 'function') {
      win.removeMenu()
    }
    const view = new WebContentsView({ webPreferences: ROULETTE_WEB_PREFERENCES })
    win.contentView.addChildView(view)
    rouletteWin = win
    rouletteView = view

    let fitTimer = null
    const fit = () => {
      if (win.isDestroyed()) return
      let width = ROULETTE_WIN_BOUNDS.width
      let height = ROULETTE_WIN_BOUNDS.height
      try {
        const cb = typeof win.getContentBounds === 'function' ? win.getContentBounds() : null
        if (cb && cb.width > 0 && cb.height > 0) {
          width = cb.width
          height = cb.height
        } else {
          const wb = win.getBounds()
          if (wb && wb.width > 0 && wb.height > 0) {
            width = wb.width
            height = wb.height
          }
        }
      } catch {
        // keep default size
      }
      try {
        view.setBounds({ x: 0, y: 0, width, height })
      } catch {
        // ignore resize during teardown
      }
    }
    fit()
    win.on('resize', fit)
    win.on('show', fit)
    win.on('maximize', fit)
    win.on('unmaximize', fit)
    view.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.maximize()
        win.show()
      }
      fit()
      fitTimer = setTimeout(() => {
        fitTimer = null
        fit()
      }, 300)
    })
    win.on('closed', () => {
      if (fitTimer) {
        clearTimeout(fitTimer)
        fitTimer = null
      }
      try {
        if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy()
      } catch {
        // ignore
      }
      if (rouletteView === view) rouletteView = null
      if (rouletteWin === win) rouletteWin = null
    })
    view.webContents.loadFile(htmlPath).catch((err) => {
      console.error('[VN-Roulette] Failed to load ui.html:', err)
    })
    return
  }

  // 回退：没有 BaseWindow/WebContentsView 的旧版 Electron
  const win = new BrowserWindow({
    ...ROULETTE_WIN_BOUNDS,
    show: false,
    title: ROULETTE_WIN_TITLE,
    backgroundColor: '#171525',
    autoHideMenuBar: true,
    webPreferences: ROULETTE_WEB_PREFERENCES
  })
  rouletteWin = win
  rouletteView = null

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.maximize()
      win.show()
    }
  })

  win.on('closed', () => {
    if (rouletteWin === win) rouletteWin = null
  })

  win.loadFile(htmlPath).catch((err) => {
    console.error('[VN-Roulette] Failed to load ui.html:', err)
  })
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
        openRouletteWindow()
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

function registerIpc() {
  const { ipcMain, shell } = getElectron()
  ipcMain.removeHandler(IPC_GET_LIBRARY)
  ipcMain.removeHandler(IPC_GET_COVER)
  ipcMain.removeHandler(IPC_LAUNCH_GAME)
  ipcMain.removeHandler(IPC_OPEN_EXTERNAL)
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

  ipcMain.handle(IPC_CLOSE_WINDOW, () => {
    if (rouletteWin && !rouletteWin.isDestroyed()) {
      rouletteWin.close()
    }
  })
}

function unregisterIpc() {
  try {
    const { ipcMain } = getElectron()
    ipcMain.removeHandler(IPC_GET_LIBRARY)
    ipcMain.removeHandler(IPC_GET_COVER)
    ipcMain.removeHandler(IPC_LAUNCH_GAME)
    ipcMain.removeHandler(IPC_OPEN_EXTERNAL)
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

    const openNow = Boolean(await pluginApi.PluginDB.getValue('openNow', false))
    if (openNow) {
      await pluginApi.PluginDB.setValue('openNow', false)
      // Delay creating the new BrowserWindow by 250ms so Vnite's db:doc-changed IPC
      // is delivered to the main window first (preventing BrowserWindow.getAllWindows()[0] hijack)
      // and the switch visibly bounces back to OFF immediately.
      setTimeout(() => {
        openRouletteWindow()
      }, 250)
    }
  } catch {
    // ignore transient db read errors
  }
}

module.exports = {
  async activate(api) {
    pluginApi = api
    console.log('[VN-Roulette] Activating plugin...')
    registerIpc()

    const hotkey = await api.PluginDB.getValue('hotkey', '')
    updateHotkey(hotkey)

    pollTimer = setInterval(pollConfig, 1500)
    console.log('[VN-Roulette] Activated.')
  },

  async deactivate() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (registeredHotkey) {
      try {
        getElectron().globalShortcut.unregister(registeredHotkey)
      } catch {
        // ignore
      }
      registeredHotkey = ''
    }
    if (rouletteView) {
      try {
        if (rouletteView.webContents && !rouletteView.webContents.isDestroyed()) {
          rouletteView.webContents.destroy()
        }
      } catch {
        // ignore
      }
    }
    if (rouletteWin && !rouletteWin.isDestroyed()) {
      rouletteWin.destroy()
    }
    rouletteWin = null
    rouletteView = null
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
