'use strict'
// What the program knows of the computer on which it runs, for the record of every session of v1 (`rig_info` in
// docs/data-format-v1.md): the screens as they are at its start, the graphics cards with their drivers, the versions. A
// paper that is based on a picture has to say on what it was shown, and a frame that came late is explained by a screen
// with another rate, or by a driver that has been changed since. It has the form of the probe `npm run rig:info`
// (scripts/rig-info.cjs), which starts a program of its own and tries WebGL as well.
//
// No side effects on require: whoever uses it hands in Electron's parts.
const os = require('os')

/** Nobody waits for the graphics card longer than this, ms */
const GPU_MS = 3000
/** Lists of some kB of what the card can do, which say nothing of how it was used */
const IS_LIST = /Extensions$|Capabilities$/

/** The versions of what runs this program, and the system below it */
const versions = () => ({
  electron: process.versions.electron, chromium: process.versions.chrome, node_in_electron: process.versions.node, v8: process.versions.v8
})
const system = () => ({
  os: os.version(), release: os.release(), system_version: process.getSystemVersion?.() ?? null, arch: os.arch(),
  session: process.env.SESSIONNAME ?? null // of Windows: at a remote desktop the frames follow a timer
})

function createRigInfo ({ app, screen }) {
  let asked = null
  /** What Chromium has found out of the graphics cards. The first time that takes half a second, so it is asked for once */
  const gpu = () => asked ??= app.getGPUInfo('complete').then(({ auxAttributes = {}, ...info }) => ({
    ...info, auxAttributes: Object.fromEntries(Object.entries(auxAttributes).filter(([name]) => !IS_LIST.test(name)))
  })).catch(error => { asked = null; throw error })

  return {
    /** Asks for what takes long, so that no session has to wait for it */
    prepare () { gpu().catch(() => {}) },
    /** As it is now, or null if nobody can say it. It never fails, because no session is to fail for it */
    async read () {
      const errors = []
      const late = new Promise(resolve => setTimeout(resolve, GPU_MS, null).unref?.())
      const gpuInfo = await Promise.race([gpu(), late]).catch(error => { errors.push(`the graphics cards: ${error.message}`); return null })
      try {
        const { formatRigInfo } = await import('./rigInfoFormat.mjs')
        return formatRigInfo({
          takenAt: new Date().toISOString(), host: os.hostname(), displays: screen.getAllDisplays(), primaryId: screen.getPrimaryDisplay().id,
          gpuInfo, gpuFeatureStatus: app.getGPUFeatureStatus(), versions: versions(), system: system(), errors
        })
      } catch (error) {
        console.error('What this computer is cannot be said:', error)
        return null
      }
    }
  }
}

module.exports = { createRigInfo, versions, system }
