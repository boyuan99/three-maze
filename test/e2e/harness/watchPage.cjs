'use strict'
// Runs in the scene window before the page's own scripts, beside the app's preload script (main.cjs adds it to
// the session). It notes in window.bench what the checks have to know and nobody can see from outside:
//   first_frame_ms   when the page began to draw (performance.now()): at the first requestAnimationFrame, which
//                    is the frame loop's
//   changes          how many changes of the document came after that, and `examples` of them
//   changes_before   how many came before: there are some if the observer sees any, for the scripts build the page
// The function of the browser that it replaces for this is back in its place after its first call.
const { webFrame } = require('electron')

function watch () {
  const bench = window.bench = { first_frame_ms: null, changes_before: 0, changes: 0, examples: [] }

  const observer = new MutationObserver((records) => {
    if (bench.first_frame_ms === null) {
      bench.changes_before += records.length
      return
    }
    bench.changes += records.length
    for (const { type, target, attributeName } of records.slice(0, 5 - bench.examples.length)) {
      const element = target.nodeType === Node.TEXT_NODE ? target.parentElement : target
      bench.examples.push(`${type} ${attributeName ?? ''} in ${element?.localName}.${element?.className}: ${target.textContent.slice(0, 60)}`)
    }
  })
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })

  const { requestAnimationFrame } = window
  window.requestAnimationFrame = (callback) => {
    window.requestAnimationFrame = requestAnimationFrame
    bench.changes_before += observer.takeRecords().length
    bench.first_frame_ms = performance.now()
    return requestAnimationFrame(callback)
  }
}

webFrame.executeJavaScript(`(${watch})()`)
