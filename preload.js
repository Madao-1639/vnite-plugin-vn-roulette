'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('vnRoulette', {
  getLibrary: () => ipcRenderer.invoke('vn-roulette:get-library'),
  getCover: (gameId) => ipcRenderer.invoke('vn-roulette:get-cover', gameId),
  launchGame: (gameId) => ipcRenderer.invoke('vn-roulette:launch-game', gameId),
  openExternal: (url) => ipcRenderer.invoke('vn-roulette:open-external', url),
  closeWindow: () => ipcRenderer.invoke('vn-roulette:close-window')
})
