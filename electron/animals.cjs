'use strict'
// The animals that have run in sessions, for the form that asks which one it is before a start
// (src/control/rest/AnimalLine.vue): what was said of each the last time, and when that was. And what somebody has typed for
// the next session and that was not used yet, so that neither a start that fails nor a window that is closed loses it.
//
// Both stay on this PC, in the user-data folder (electron/stores.cjs), and nothing of them goes into a log. Which fields
// there are and what is right in them is no matter of this file: the one list is schema/subject-v1.schema.json, to which
// the form, the rig runtime and the backend of v0.3 hold what is typed.
//
// No side effects on require: electron/main.js hands in Electron's parts.

const MOST_ANIMALS = 200
/** So long what is typed can be, letters of JSON: the notes are meant for some sentences */
const LONGEST = 50_000

const isAnimal = (one) => typeof one?.subject?.id === 'string' && Number.isFinite(one.ranAt)

/** `store`: { animals: [{ subject, ranAt }], typed } (electron/stores.cjs) */
function createAnimals ({ ipcMain, store, isControlPage }) {
  /** Whatever stands there: another version may have written it, or a file have been damaged */
  const read = ({ animals, typed }) => ({ animals: Array.isArray(animals) ? animals.filter(isAnimal) : [], typed: typeof typed === 'object' ? typed : null })

  ipcMain.handle('get-animals', async (event) => isControlPage(event) ? read(await store.read()) : null)
  ipcMain.handle('keep-typed-animal', (event, typed) => {
    if (!isControlPage(event) || typeof typed !== 'object' || JSON.stringify(typed).length > LONGEST) return false
    return store.change(kept => ({ ...kept, typed })).catch(() => false)
  })

  return {
    /** A session with this animal has begun. It is the first of the list then, as it was described now, and nothing typed is left */
    async ran (subject, at = Date.now()) {
      const isKept = await store.change(kept => ({
        animals: [{ subject, ranAt: at }, ...read(kept).animals.filter(one => one.subject.id !== subject.id)].slice(0, MOST_ANIMALS), typed: null
      })).catch(() => false)
      if (!isKept) console.error('The list of the animals is not kept: the disk did not take it')
    }
  }
}

module.exports = { createAnimals }
