'use strict'
// What the rig runtime of a session is told and nobody else is to read, above all of the animal: on a command line every
// program and every user of the computer could read it. So it goes in files in the user-data folder, which only this user
// can open, and these are there for the moment in which the runtime reads them. One that a crash has left is removed at
// the next start of the program.
//
// No side effects on require: electron/main.js hands in the folder.
const fs = require('fs')
const path = require('path')

/** `folder`: for these files alone */
function createHandover (folder) {
  return {
    /** Writes something as JSON into a file, and gives its path. Fails if the disk does not take it */
    async give (name, what) {
      const file = path.join(folder, `${name}.json`)
      await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 })
      await fs.promises.writeFile(file, JSON.stringify(what), { mode: 0o600 })
      return file
    },
    /** Removes them all. There is one session at a time, so none of another one lies there */
    clear: () => fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5 })
      .catch(error => console.error('What the rig runtime was told is not removed:', error.code))
  }
}

module.exports = { createHandover }
