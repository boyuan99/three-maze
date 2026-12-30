'use strict'
// What the checks have to know of a picture of the scene window (an Electron NativeImage): how bright it is, as a whole
// and in parts, how much contrast it has and how many colours

function imageStats (img) {
  const { width, height } = img.getSize()
  const bmp = img.toBitmap() // BGRA
  if (!width || !height || bmp.length < width * height * 4) return { width, height, blank: true, reason: 'empty image' }
  const region = (x0, x1, y0, y1) => {
    let n = 0; let sum = 0; let sum2 = 0; let nonBg = 0; let max = 0
    const colors = new Set()
    for (let y = y0; y < y1; y += 2) { // every 2nd pixel each way keeps the main thread free
      for (let x = x0; x < x1; x += 2) {
        const i = (y * width + x) * 4
        const b = bmp[i]; const g = bmp[i + 1]; const r = bmp[i + 2]
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        n++; sum += lum; sum2 += lum * lum
        if (lum > max) max = lum
        if (Math.abs(r - 0x1a) > 6 || Math.abs(g - 0x1a) > 6 || Math.abs(b - 0x1a) > 6) nonBg++
        if ((x & 7) === 0 && (y & 7) === 0) colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
      }
    }
    const mean = sum / n
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
    return { mean: +mean.toFixed(2), std: +std.toFixed(2), max: +max.toFixed(2), non_bg_fraction: +(nonBg / n).toFixed(4), distinct_colors: colors.size }
  }
  const full = region(0, width, 0, height)
  // The 3D view without the error box (centre): the left 55 %
  const scene = region(0, Math.floor(width * 0.55), 0, height)
  // Only what a box with writing in this corner would cover whole: beside or below it the wall would still be in full light
  const upperRight = region(Math.ceil(width * 0.82), Math.floor(width * 0.97), 0, Math.floor(height * 0.42))
  return { width, height, brightest: brightest(bmp), full, scene_region: scene, upper_right: upperRight, blank: scene.std < 3 || scene.distinct_colors < 8 }
}

/** The highest value of a colour in every step-th pixel of a picture: 0 if it is black */
function brightest (bmp, step = 1) {
  let max = 0
  for (let i = 0; i < bmp.length; i += 4 * step) max = Math.max(max, bmp[i], bmp[i + 1], bmp[i + 2])
  return max
}

module.exports = { imageStats, brightest }
