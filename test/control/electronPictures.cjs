'use strict'
// Takes the pictures of pictures.mjs, and says how each differs from another of the same name.
const { nativeImage } = require('electron')
const fs = require('fs')
const path = require('path')

/**
 * Two places are the same if they differ by no more, of 255, in their light, as the mean of three pixels in a row, and in each part of their
 * colour, as the mean of nine. The edges of letters are in greys in one picture and in colours in another, which nobody sees and which is no
 * difference of the page.
 */
const SAME = 20
/** For each pixel the mean of those round it in its row, `reach` to each side */
function meansOf (values, width, height, reach) {
  const means = new Float32Array(values.length)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let sum = 0
    for (let x = -reach; x < width; x++) {
      if (x + reach < width) sum += values[row + x + reach]
      if (x - reach - 1 >= 0) sum -= values[row + x - reach - 1]
      if (x >= 0) means[row + x] = sum / (Math.min(width - 1, x + reach) - Math.max(0, x - reach) + 1)
    }
  }
  return means
}
/** The light and the three parts of the colour of a picture, `width` and `height` of it */
function softened (image, width, height) {
  const bitmap = image.toBitmap(), wide = image.getSize().width, parts = [0, 1, 2].map(() => new Uint8Array(width * height)), light = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = 4 * (y * wide + x), to = y * width + x
      for (let part = 0; part < 3; part++) light[to] += (parts[part][to] = bitmap[from + part]) / 3
    }
  }
  return { bitmap, light: meansOf(light, width, height, 1), parts: parts.map(part => meansOf(part, width, height, 4)) }
}
/** Between the pictures that lie side by side, px */
const GAP = 24

/** The parts of the page and where they are, from the largest to the smallest: what differs is told by their names */
const PARTS = `(() => [...document.querySelectorAll('.control > *, .page > *, [data-key], .voice__state, .voice__why, .voice__act, .facts, .picture, .picture figcaption, .line, .tabs, .module__head')].flatMap((element) => {
  const { left, top, width, height } = element.getBoundingClientRect(), name = element.dataset.key ?? element.className.toString().split(' ')[0]
  return width > 0 && height > 0 && name ? [{ name, left, top, width, height }] : []
}).sort((a, b) => b.width * b.height - a.width * a.height))()`

function compare (mine, other, parts, scale) {
  const a = mine.getSize(), b = other.getSize(), width = Math.min(a.width, b.width), height = Math.min(a.height, b.height)
  const one = softened(mine, width, height), two = softened(other, width, height), p = one.bitmap, q = two.bitmap, marks = Buffer.alloc(4 * width * height, 255), found = new Map()
  let count = 0
  // The smallest part at each pixel
  const partAt = new Int16Array(width * height).fill(-1)
  parts.forEach(({ left, top, width: w, height: h }, i) => {
    const x0 = Math.max(0, Math.round(left * scale)), x1 = Math.min(width, Math.round((left + w) * scale)), y0 = Math.max(0, Math.round(top * scale)), y1 = Math.min(height, Math.round((top + h) * scale))
    for (let y = y0; y < y1; y++) partAt.fill(i, y * width + Math.min(x0, x1), y * width + x1)
  })
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x, i = 4 * (y * a.width + x), k = 4 * at
      const differs = Math.abs(one.light[at] - two.light[at]) > SAME || one.parts.some((part, n) => Math.abs(part[at] - two.parts[n][at]) > SAME)
      if (!differs) {
        const grey = 200 + Math.round((p[i] + p[i + 1] + p[i + 2]) / 3 * 0.2)
        marks[k] = marks[k + 1] = marks[k + 2] = grey
        continue
      }
      count++
      marks[k] = marks[k + 1] = 40 // red, in the order blue, green, red
      marks[k + 2] = 220
      const part = parts[partAt[at]]?.name ?? 'the page'
      found.set(part, (found.get(part) ?? 0) + 1)
    }
  }
  const beside = Buffer.alloc(4 * (3 * width + 2 * GAP) * height, 128)
  for (let y = 0; y < height; y++) {
    q.copy(beside, 4 * y * (3 * width + 2 * GAP), 4 * y * b.width, 4 * (y * b.width + width))
    p.copy(beside, 4 * (y * (3 * width + 2 * GAP) + width + GAP), 4 * y * a.width, 4 * (y * a.width + width))
    marks.copy(beside, 4 * (y * (3 * width + 2 * GAP) + 2 * (width + GAP)), 4 * y * width, 4 * (y + 1) * width)
  }
  const percent = (n) => `${(100 * n / (width * height)).toFixed(2)} %`
  return {
    percent: percent(count), isSameSize: a.width === b.width && a.height === b.height,
    where: [...found].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([part, n]) => `${part} ${percent(n)}`).join(', '),
    beside: nativeImage.createFromBitmap(beside, { width: 3 * width + 2 * GAP, height })
  }
}

/** Where an element is, px of the picture */
const placeOf = (selector, scale) => `(() => {
  const { left, top, width, height } = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect() ?? {}
  return width ? { x: Math.floor(left * ${scale}), y: Math.floor(top * ${scale}), width: Math.ceil(width * ${scale}), height: Math.ceil(height * ${scale}) } : null
})()`

module.exports = async function pictures ({ task: { states, themes, sizes, scale, out, other, live, part, zoom, audit }, createPage, wait, errors }) {
  fs.mkdirSync(out, { recursive: true })
  const page = await createPage(...sizes[0], scale)
  await page.open('still')
  const all = await page.run('import("/test/control/states.ts").then(({ STATES }) => Object.keys(STATES))'), wanted = states.includes('all') ? all : states
  const unknown = wanted.filter(state => !all.includes(state))
  if (unknown.length) {
    console.log(`There is no state ${unknown.join(', ')}. There are ${all.join(', ')}`)
    return false
  }
  let count = 0, isGood = true
  /** What the audit says, and in which pictures: most of it is the same in many */
  const remarks = new Map(), auditor = fs.readFileSync(path.join(__dirname, 'audit.js'), 'utf8')
  const began = Date.now()
  for (const [width, height] of sizes) {
    page.window.setContentSize(width, height)
    for (const theme of themes) {
      for (const state of wanted) {
        const name = `${state}-${theme}-${width}${scale === 1 ? '' : `@${scale}`}`
        await page.open(`state=${state}&theme=${theme}${live ? '' : '&still'}`)
        await wait(live || 60)
        const place = part ? await page.run(placeOf(part, scale)) : null
        if (part && !place) console.log(`${name}: nothing on the page is ${part}`)
        const cut = (image) => place ? image.crop(place) : image, enlarged = (image) => zoom === 1 ? image : image.resize({ width: Math.round(image.getSize().width * zoom) })
        const image = cut(await page.window.webContents.capturePage())
        fs.writeFileSync(path.join(out, `${name}.png`), enlarged(image).toPNG())
        count++
        const file = other && path.join(other, `${name}.png`)
        if (file && fs.existsSync(file)) {
          const parts = (await page.run(PARTS)).map(one => ({ ...one, left: one.left - (place?.x ?? 0) / scale, top: one.top - (place?.y ?? 0) / scale }))
          const { percent, isSameSize, where, beside } = compare(image, cut(nativeImage.createFromPath(file)), parts, scale)
          fs.writeFileSync(path.join(out, `${name}.beside.png`), enlarged(beside).toPNG())
          console.log(`${name}: ${percent} differs${isSameSize ? '' : ' (of another size)'}${where && `: ${where}`}`)
        } else if (file) console.log(`${name}: there is no other picture of it`)
        if (audit) for (const remark of await page.run(auditor)) remarks.set(remark, [...remarks.get(remark) ?? [], name])
        for (const error of errors.splice(0)) {
          isGood = false
          console.log(`${name}: ${error}`)
        }
      }
    }
  }
  for (const [remark, names] of remarks) console.log(`${remark}   [${names.length}: ${names.slice(0, 3).join(', ')}]`)
  if (audit) console.log(`${remarks.size} remarks`)
  console.log(`${count} pictures in ${((Date.now() - began) / 1000).toFixed(1)} s: ${out}`)
  return isGood
}
