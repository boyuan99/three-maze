'use strict'
// The place of a window, for the next time that it opens: of the control window (controlWindow.cjs) and of those beside it
// (sideWindow.cjs).
//
// No side effects on require: whoever uses it hands in Electron's screen.

/** From the upper edge of a window to the middle of its title bar, CSS pixels: there one takes hold of it */
const GRIP = 22

/** The place that was kept, no larger than its screen, if one can still take hold of the window there; else null */
function lastPlace (screen, kept) {
  if (!['x', 'y', 'width', 'height'].every(side => Number.isFinite(kept?.[side]))) return null
  const grip = { x: Math.round(kept.x + kept.width / 2), y: Math.round(kept.y + GRIP) }
  const { x, y, width, height } = screen.getDisplayNearestPoint(grip).workArea
  if (grip.x < x || grip.x >= x + width || grip.y < y || grip.y >= y + height) return null
  return { x: kept.x, y: kept.y, width: Math.min(kept.width, width), height: Math.min(kept.height, height) }
}

/** What is to be kept of the place of a window. `usualOn(display)` gives where it opens on a screen for the first time */
function placeOf (screen, window, usualOn) {
  // One that fills half of the screen, as Windows arranges it, is where it is; its normal place is an earlier one
  const isElsewhere = window.isMaximized() || window.isMinimized() || window.isFullScreen()
  const place = isElsewhere ? window.getNormalBounds() : window.getBounds()
  const isMaximized = window.isMaximized()
  // One that came to another screen as it was, maximised, has its normal place still on the first
  const on = screen.getDisplayMatching(window.getBounds())
  const hasMoved = isMaximized && screen.getDisplayMatching(place).id !== on.id
  return { ...(hasMoved ? usualOn(on) : place), isMaximized }
}

/**
 * Where the screen is scaled, Windows makes a window some pixels larger than it was asked for, and with every
 * start it would grow: what is too much is taken off again
 */
function putAt (window, place) {
  const ask = { ...place }
  for (let i = 0; i < 3; i++) {
    window.setBounds(ask)
    const { width, height } = window.getBounds()
    if (width === place.width && height === place.height) return
    ask.width += place.width - width
    ask.height += place.height - height
  }
}

module.exports = { lastPlace, placeOf, putAt }
