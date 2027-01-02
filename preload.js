'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('vnRoulette', {
  getLibrary: () => ipcRenderer.invoke('vn-roulette:get-library'),
  getCover: (gameId) => ipcRenderer.invoke('vn-roulette:get-cover', gameId),
  launchGame: (gameId) => ipcRenderer.invoke('vn-roulette:launch-game', gameId),
  openExternal: (url) => ipcRenderer.invoke('vn-roulette:open-external', url),
  closeWindow: () => ipcRenderer.invoke('vn-roulette:close-window'),
  getHostTheme: () => ipcRenderer.invoke('vn-roulette:get-host-theme'),
  onHostTheme: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, theme) => callback(theme)
    ipcRenderer.on('vn-roulette:host-theme', listener)
    return () => ipcRenderer.removeListener('vn-roulette:host-theme', listener)
  }
})
