'use strict'
// Runs in the stimulus window before the page's own scripts, beside the app's preload script (scenario.mjs adds it to the
// session). It notes in window.seen what nobody can see from outside:
//   frames   of every picture when the page began with it and when it was drawn (performance.now()), and the eye in it as the
//            graphics card is told of it: its heading, rad, and its place beside the first point light of the maze, cm
//   moves    of every movement of the mouse when it was made and when the page heard of it, and movementX
//   keys     of every key that was pressed when that was, and its code
// It is for a level eye in a maze whose boxes are not turned, such as Hallway04: a shader without a use for the view is told
// only how the boxes lie to it.
const { webFrame } = require('electron')

function watch () {
  const seen = window.seen = { frames: [], moves: [], keys: [] }
  const names = new WeakMap(), { getUniformLocation, uniformMatrix4fv, uniform3f } = WebGL2RenderingContext.prototype
  let from = '', heading = null, light = null
  Object.assign(WebGL2RenderingContext.prototype, {
    getUniformLocation (program, name) {
      const location = getUniformLocation.call(this, program, name)
      if (location) names.set(location, name)
      return location
    },
    uniformMatrix4fv (location, transpose, matrix, ...rest) {
      const name = names.get(location)
      if (name === 'viewMatrix' || (name === 'modelViewMatrix' && from !== 'viewMatrix')) {
        from = name
        heading = Math.atan2(matrix[2], matrix[0])
      }
      return uniformMatrix4fv.call(this, location, transpose, matrix, ...rest)
    },
    uniform3f (location, x, y, z) {
      if (names.get(location) === 'pointLights[0].position') light = { x, z }
      return uniform3f.call(this, location, x, y, z)
    }
  })
  const { requestAnimationFrame } = window
  window.requestAnimationFrame = callback => requestAnimationFrame((time) => {
    const began = performance.now()
    callback(time)
    if (!light) return
    const sin = Math.sin(heading), cos = Math.cos(heading)
    seen.frames.push({ began, drawn: performance.now(), heading, x: -(cos * light.x + sin * light.z), z: sin * light.x - cos * light.z })
  })
  document.addEventListener('mousemove', ({ timeStamp, movementX }) => { seen.moves.push({ time: timeStamp, heard: performance.now(), movementX }) }, true)
  document.addEventListener('keydown', ({ timeStamp, code }) => { seen.keys.push({ time: timeStamp, code }) }, true)
}

webFrame.executeJavaScript(`(${watch})()`)
