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
const IPC_OPEN_WINDOW = 'vn-roulette:open-window'
const IPC_CLOSE_WINDOW = 'vn-roulette:close-window'

const TITLEBAR_ENTRY_ID = 'vn-roulette-titlebar-entry'
const TITLEBAR_STYLE_ID = 'vn-roulette-titlebar-style'

let pluginApi = null
let rouletteWin = null
let rouletteView = null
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

function buildMountTitlebarEntryScript() {
  return `(() => {
    const ENTRY_ID = ${JSON.stringify(TITLEBAR_ENTRY_ID)};
    const STYLE_ID = ${JSON.stringify(TITLEBAR_STYLE_ID)};
    const IPC_CHANNEL = ${JSON.stringify(IPC_OPEN_WINDOW)};

    if (window.vnRouletteTitlebarTimer) {
      clearInterval(window.vnRouletteTitlebarTimer);
      window.vnRouletteTitlebarTimer = null;
    }
    if (window.vnRouletteTitlebarObserver) {
      try {
        window.vnRouletteTitlebarObserver.disconnect();
      } catch {}
      window.vnRouletteTitlebarObserver = null;
    }

    const ensureStyle = () => {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = \`
        #\${ENTRY_ID} {
          display: inline-flex;
          align-items: center;
          height: 100%;
          flex-shrink: 0;
          -webkit-app-region: no-drag;
        }
        #\${ENTRY_ID} .vn-roulette-titlebar-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          height: 32px;
          padding: 0 11px;
          border-radius: 6px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: var(--primary, #5b78c7);
          color: var(--primary-foreground, #ffffff);
          font-size: 12px;
          font-weight: 600;
          line-height: 1;
          white-space: nowrap;
          cursor: pointer;
          user-select: none;
          -webkit-app-region: no-drag;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
          transition: transform 120ms ease, filter 120ms ease, box-shadow 120ms ease;
        }
        #\${ENTRY_ID} .vn-roulette-titlebar-btn:hover {
          filter: brightness(1.08);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
        }
        #\${ENTRY_ID} .vn-roulette-titlebar-btn:active {
          transform: scale(0.97);
        }
        #\${ENTRY_ID} .vn-roulette-titlebar-btn svg {
          width: 15px;
          height: 15px;
          flex-shrink: 0;
        }
      \`;
      (document.head || document.documentElement).appendChild(style);
    };

    const createEntry = () => {
      const wrapper = document.createElement('div');
      wrapper.id = ENTRY_ID;
      wrapper.className = 'non-draggable';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vn-roulette-titlebar-btn non-draggable';
      btn.title = '打开「随机开坑 / VN Roulette」';
      btn.setAttribute('aria-label', '打开随机开坑窗口');
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3.5"></rect><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"></circle><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"></circle></svg><span>随机开坑</span>';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.electron && window.electron.ipcRenderer && typeof window.electron.ipcRenderer.invoke === 'function') {
          window.electron.ipcRenderer.invoke(IPC_CHANNEL).catch(() => {});
        }
      });

      wrapper.appendChild(btn);
      return wrapper;
    };

    const syncSlot = (slot) => {
      const hasLibraryControls = Array.from(slot.children).some((el) => el.id !== ENTRY_ID);
      const existing = document.getElementById(ENTRY_ID);
      if (hasLibraryControls) {
        ensureStyle();
        if (!existing) {
          slot.appendChild(createEntry());
        } else if (existing.parentElement !== slot) {
          slot.appendChild(existing);
        }
      } else if (existing) {
        existing.remove();
      }
    };

    const attachOnce = () => {
      const titlebar = document.querySelector('[data-titlebar="true"]');
      if (!titlebar) return false;
      const mainArea = titlebar.firstElementChild;
      if (!mainArea || mainArea.children.length < 2) return false;

      const librarySlot = mainArea.children[1];
      syncSlot(librarySlot);

      const observer = new MutationObserver(() => {
        syncSlot(librarySlot);
      });
      observer.observe(librarySlot, { childList: true, subtree: false });
      window.vnRouletteTitlebarObserver = observer;
      return true;
    };

    if (attachOnce()) return 'attached';

    let attempts = 0;
    window.vnRouletteTitlebarTimer = setInterval(() => {
      attempts += 1;
      if (attachOnce() || attempts >= 30) {
        clearInterval(window.vnRouletteTitlebarTimer);
        window.vnRouletteTitlebarTimer = null;
      }
    }, 200);
    return 'waiting';
  })();`
}

function buildUnmountTitlebarEntryScript() {
  return `(() => {
    if (window.vnRouletteTitlebarTimer) {
      clearInterval(window.vnRouletteTitlebarTimer);
      window.vnRouletteTitlebarTimer = null;
    }
    if (window.vnRouletteTitlebarObserver) {
      try {
        window.vnRouletteTitlebarObserver.disconnect();
      } catch {}
      window.vnRouletteTitlebarObserver = null;
    }
    const entry = document.getElementById(${JSON.stringify(TITLEBAR_ENTRY_ID)});
    if (entry) entry.remove();
    const style = document.getElementById(${JSON.stringify(TITLEBAR_STYLE_ID)});
    if (style) style.remove();
    return 'unmounted';
  })();`
}

function getMainWindows() {
  const { BrowserWindow } = getElectron()
  return BrowserWindow.getAllWindows().filter((win) => {
    if (!win || win.isDestroyed()) return false
    if (win === rouletteWin) return false
    return true
  })
}

function applyTitlebarEntryToWebContents(wc, enabled) {
  if (!wc || wc.isDestroyed()) return
  const script = enabled ? buildMountTitlebarEntryScript() : buildUnmountTitlebarEntryScript()
  wc.executeJavaScript(script).catch(() => {
    // ignore transient navigation or teardown errors
  })
}

function attachMainWindow(win) {
  if (!win || win.isDestroyed() || win === rouletteWin) return
  const wc = win.webContents
  if (!wc || wc.isDestroyed()) return

  if (!attachedWebContents.has(wc)) {
    const onDidFinishLoad = () => {
      if (titlebarEntryEnabled) {
        applyTitlebarEntryToWebContents(wc, true)
      }
    }
    const onDestroyed = () => {
      attachedWebContents.delete(wc)
    }
    wc.on('did-finish-load', onDidFinishLoad)
    wc.once('destroyed', onDestroyed)
    attachedWebContents.set(wc, { onDidFinishLoad, onDestroyed })
  }

  if (!wc.isLoading()) {
    applyTitlebarEntryToWebContents(wc, titlebarEntryEnabled)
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

  for (const [wc, handlers] of attachedWebContents.entries()) {
    try {
      if (wc && !wc.isDestroyed()) {
        wc.off('did-finish-load', handlers.onDidFinishLoad)
        wc.off('destroyed', handlers.onDestroyed)
        applyTitlebarEntryToWebContents(wc, false)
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

  ipcMain.handle(IPC_OPEN_WINDOW, () => {
    openRouletteWindow()
    return true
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
  buildMountTitlebarEntryScript,
  buildUnmountTitlebarEntryScript,

  async activate(api) {
    pluginApi = api
    console.log('[VN-Roulette] Activating plugin...')
    registerIpc()

    const hotkey = await api.PluginDB.getValue('hotkey', '')
    updateHotkey(hotkey)

    const showTitlebarEntry = Boolean(await api.PluginDB.getValue('showTitlebarEntry', true))
    titlebarEntryEnabled = showTitlebarEntry
    setupTitlebarEntryLifecycle()

    pollTimer = setInterval(pollConfig, 1500)
    console.log('[VN-Roulette] Activated.')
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
