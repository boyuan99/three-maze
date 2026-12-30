'use strict'
// Electron's main process of one session of run.mjs: the stimulus window of a v1 session, full HD, and with VIEW_QUERY
// beside it a page with the operator's live view, as the control window has it (test/scenes/viewPage.ts), or with
// CONTROL_URL the whole of that window (test/control). Both are drawn offscreen, at a fixed 60 Hz, and nothing is shown.
//
// Environment: APP_URL, SCENE_QUERY (the route's query, without '?'), VIEW_QUERY or CONTROL_URL (optional), OUT_FILE.
// It writes there what the view says of itself and what every process has used, as soon as the scene shows its end.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const { APP_URL, SCENE_QUERY, VIEW_QUERY, CONTROL_URL, OUT_FILE } = process.env
const TIMEOUT_MS = 180000

process.on('uncaughtException', (error) => { // without a listener it would be a visible dialog
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.setPath('userData', path.join(path.dirname(OUT_FILE), 'electron-userdata'))
app.on('window-all-closed', () => {})

function openWindow (width, height) {
  const win = new BrowserWindow({
    show: false, width, height, useContentSize: true, backgroundColor: '#000000',
    webPreferences: { offscreen: { deviceScaleFactor: 1 }, backgroundThrottling: false, contextIsolation: true, sandbox: true }
  })
  win.on('show', () => win.hide())
  win.setContentSize(width, height)
  win.webContents.setFrameRate(60)
  return win
}

app.whenReady().then(async () => {
  // The control window is there before a session begins, with all that it has read
  const control = CONTROL_URL && openWindow(1440, 900), result = {}
  const usedBy = page => app.getAppMetrics().find(({ pid }) => pid === page.webContents.getOSProcessId())
  if (control) {
    await control.loadURL(CONTROL_URL)
    await control.webContents.executeJavaScript('new Promise(done => { const look = () => document.documentElement.dataset.ready === "yes" ? setTimeout(done, 1000) : setTimeout(look, 100); look() })', true)
  }
  const scene = openWindow(1920, 1080), view = VIEW_QUERY && openWindow(640, 400)
  try {
    const from = Date.now(), before = control && usedBy(control).cpu.cumulativeCPUUsage
    await scene.loadURL(`${APP_URL}/#/v1/experiment?${SCENE_QUERY}`)
    if (view) await view.loadURL(`${APP_URL}/view/test/scenes/view.html?${VIEW_QUERY}`)
    for (const started = Date.now(); !result.screen && Date.now() - started < TIMEOUT_MS;) {
      await new Promise(resolve => setTimeout(resolve, 200))
      result.screen = await scene.webContents.executeJavaScript('document.querySelector(".scene-screen h3")?.innerText ?? null', true)
    }
    if (view) result.view = await view.webContents.executeJavaScript('window.viewResult()', true)
    if (control) {
      const { cpu, memory } = usedBy(control), told = await control.webContents.executeJavaScript('(({ status, trials }) => ({ trials: trials.length, world: status.world, blink: Math.round(performance.memory.usedJSHeapSize / 2 ** 20) }))(hands.control.session.value)', true)
      result.control = { msPerS: Math.round(1000 * (cpu.cumulativeCPUUsage - before) / ((Date.now() - from) / 1000)), memoryMB: Math.round(memory.workingSetSize / 1024), heapMB: told.blink, trials: told.trials }
    }
    result.processes = app.getAppMetrics().map(({ type, cpu, memory }) => ({ type, cpuS: cpu.cumulativeCPUUsage, workingSetKB: memory.workingSetSize }))
  } catch (error) {
    result.error = String(error && error.stack ? error.stack : error)
  }
  fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2))
  app.exit(0)
})
