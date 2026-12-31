'use strict'
// The main process of the control window's list for the visual harness (test/designer/shoot-main.cjs), so that a
// scenario can import a maze and open it with an experiment, as src/stores/library.ts does it for the list: the
// handler of the dialog is the app's own code, taken from electron/main.js (test/e2e/harness/mainjs.cjs), the
// experiments and mazes are those of the checkout, and the images come through the app's own electron/mazeFiles.cjs.
// Imported mazes stay in memory. Opening a scene shows it in the same window instead of full screen on another
// display.
const fs = require('fs')
const path = require('path')
const { createDesigns } = require('../../electron/designs.cjs')
const { createLibrary } = require('../../electron/experiments.cjs')
const { createMazeFiles } = require('../../electron/mazeFiles.cjs')
const { createStores } = require('../../electron/stores.cjs')
const { grab, readMainJs } = require('../e2e/harness/mainjs.cjs')

const REPO_ROOT = path.resolve(__dirname, '..', '..')

function registerAppHandlers ({ ipcMain, protocol, dialog, userData, openScene }) {
  const stores = createStores(userData), mazeFiles = createMazeFiles({ store: stores.mazeFolders })
  mazeFiles.serve(protocol)
  // eslint-disable-next-line no-new-func
  new Function('ipcMain', 'dialog', 'controlWindow', 'fs', 'path', 'process', 'runMode', 'mazeFiles', '__dirname', grab(readMainJs(REPO_ROOT), "ipcMain.handle('select-maze-file'"))(
    ipcMain, dialog, () => null, fs, path, { cwd: () => REPO_ROOT, resourcesPath: REPO_ROOT }, 'development', mazeFiles, path.join(REPO_ROOT, 'electron'))
  const library = createLibrary({ checkout: REPO_ROOT, baseFor: mazeFiles.baseFor })
  const designs = createDesigns({ ipcMain, store: stores.designs, checkout: REPO_ROOT, baseFor: mazeFiles.baseFor, isControlPage: () => true, isDesigner: () => true })
  ipcMain.handle('get-library', async () => ({ ...await library.read(), designs: await designs.read() }))

  const stored = {}
  const controls = {}
  let open = null
  ipcMain.handle('get-stored-scenes', () => stored)
  ipcMain.handle('store-custom-scene', (event, scene) => { stored[scene.id] = scene; return true })
  ipcMain.handle('delete-stored-scene', (event, id) => { delete stored[id]; return true })
  ipcMain.handle('get-stored-control-files', () => controls)
  ipcMain.handle('store-control-file', (event, id, file) => { controls[id] = file; return true })
  ipcMain.handle('delete-control-file', (event, id) => { delete controls[id]; return true })
  ipcMain.handle('get-session-records', () => [])
  ipcMain.handle('get-store-problems', () => [])
  ipcMain.handle('open-scene', (event, id, { config, experimentFile }) => {
    open = { sceneName: id, config, experimentFile }
    openScene(id)
    return { isOpen: true, why: '' }
  })
  ipcMain.handle('get-scene-config', () => open)
  ipcMain.handle('get-window-display-info', () => null)
  ipcMain.handle('get-ws-port', () => '1') // no backend: a scenario plays it
}

module.exports = { registerAppHandlers }
