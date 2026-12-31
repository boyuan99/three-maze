// What the scenarios of the World workspace, of its looks and of the parts (world-*.mjs, look-*.mjs,
// parts-*.mjs) share: the hands and eyes of a person at the list, the sheets, the materials and skies
// of the scene designer.
// Everything is done with the mouse and the keys; the experiment is read from the file that was saved,
// as a rig would read it.
import fs from 'node:fs'
import path from 'node:path'

const devtools = async (page, command, params) => {
  const { debugger: port } = page.webContents
  if (!port.isAttached()) port.attach('1.3')
  return port.sendCommand(command, params)
}

/** Opens the designer at a route, with the materials in the tray. */
export async function openDesigner (page, route, { tray = true } = {}) {
  await page.goto(route)
  await page.waitFor('.tray__tab', { timeout: 10000 })
  if (!tray) return
  if (!await page.count('.materials')) await page.click('.tray__tab>>text=Materials')
  await page.waitFor('.sample')
}

/** The middle of a field, found by the label of its row; `within`: the sheet or the dialog. */
export function field (page, label, { within = '.page__sheet', part = '.number__field' } = {}) {
  return page.waitFor((label, within, part) => {
    const row = [...document.querySelectorAll(`${within} .row`)].find(r => r.querySelector('.row__label')?.textContent.trim() === label)
    const box = row?.querySelector(part)
    if (!box) return null
    box.scrollIntoView({ block: 'nearest' })
    const r = box.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  }, { args: [label, within, part], what: `the field ${label}` })
}

/** The words in every line that is found, each with its baseline, CSS pixels below the top of the line. */
export const linesOf = (page, selector) => page.evaluate(selector => [...document.querySelectorAll(selector)].map((line) => {
  // Something of no size before a text, or beside a field, has its lower edge on the baseline
  const { top } = line.getBoundingClientRect(), probe = document.createElement('span')
  const low = () => Math.round(probe.getBoundingClientRect().bottom - top)
  const texts = [], walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) if (walker.currentNode.data.trim()) texts.push(walker.currentNode)
  const found = texts.map((text) => {
    const box = document.createElement('span')
    probe.style.cssText = 'display: inline-block; width: 0; height: 0'
    text.replaceWith(box)
    box.append(probe, text)
    const at = low()
    box.replaceWith(text)
    return [text.data, at]
  })
  for (const input of line.querySelectorAll('input')) {
    probe.style.cssText = 'align-self: baseline'
    input.style.alignSelf = 'baseline'
    input.after(probe)
    found.push([input.value || input.placeholder, low()])
    input.style.alignSelf = ''
    probe.remove()
  }
  return found
}), selector)

/** Types a number into a field and ends with Enter. */
export async function enter (page, label, text, options) {
  await page.click(await field(page, label, options))
  await page.type(text)
  await page.press('Enter')
}

/**
 * Takes something up that carries data (HTML drag and drop), brings it over a place and lets it go.
 * Chromium hands the drag to us instead of to the system, whose drags a hidden window cannot see.
 */
export async function carry (page, from, to, during = async () => {}) {
  const { debugger: port } = page.webContents
  const start = await page.point(from)
  await devtools(page, 'Input.setInterceptDrags', { enabled: true })
  const taken = new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`nothing was taken up at ${from}`)), 5000)
    port.on('message', function listen (event, method, params) {
      if (method !== 'Input.dragIntercepted') return
      clearTimeout(late)
      port.off('message', listen)
      resolve(params.data)
    })
  })
  const mouse = (type, { x, y }) => devtools(page, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  await mouse('mousePressed', start)
  for (const by of [6, 12, 18]) await mouse('mouseMoved', { x: start.x + by, y: start.y + by / 2 })
  const data = await taken
  const end = await page.point(to)
  for (const type of ['dragEnter', 'dragOver']) await devtools(page, 'Input.dispatchDragEvent', { type, ...end, data })
  await during()
  await devtools(page, 'Input.dispatchDragEvent', { type: 'drop', ...end, data })
  await mouse('mouseReleased', end)
  await devtools(page, 'Input.setInterceptDrags', { enabled: false })
  await page.sleep(80)
}

/** Drops files on an element, as from the desktop: [{ name, type, base64 }]. */
export const dropFiles = (page, selector, files) => page.evaluate((selector, files) => {
  const data = new DataTransfer()
  for (const { name, type, base64 } of files) data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, { type }))
  const at = document.querySelector(selector)
  for (const kind of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }))
}, selector, files)

let saves = 0
/** Saves with Ctrl+S (the first time under a new name) and reads what is on the disk then. */
export async function saved (page, name = 'look') {
  const file = path.join(page.filesDir, `${name}.experiment.json`)
  if (!fs.existsSync(file)) page.answerDialog(`${name}.experiment.json`)
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  await page.press('Control+S')
  for (let i = 0; i < 100 && (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') === before); i++) await page.sleep(40)
  await page.sleep(60)
  const experiment = JSON.parse(fs.readFileSync(file, 'utf8'))
  const world = Object.values(experiment.worlds)[0]
  const nodes = (list) => list.flatMap(node => node.children ? nodes(node.children) : [node])
  const folder = path.join(page.filesDir, 'assets')
  return {
    save: ++saves, experiment, world,
    /** What a thing wears. */
    wears: id => nodes(world.objects).find(node => node.id === id)?.material,
    /** The bytes of an image the experiment names. */
    image: at => fs.readFileSync(path.join(page.filesDir, at)),
    /** Images beside the experiment that it does not name. */
    strays: fs.existsSync(folder) ? fs.readdirSync(folder).filter(at => !JSON.stringify(experiment).includes(`assets/${at}"`)) : []
  }
}

/** Somebody who builds a maze and saves it as `name`: b.name can become that of another file. */
export function builder (page, name) {
  const word = text => `.head__group .word>>text=${text}`
  /** Where the pointer is on the floor, as the line under the view says it. */
  const pointer = async (at) => {
    await page.move(at)
    await page.sleep(60)
    return page.evaluate(() => [...document.querySelectorAll('.caption__at b')].map(e => Number(e.textContent.replace('\u2212', '-'))))
  }
  const b = {
    name,
    line: (ref, more) => page.click(`[data-key="${ref}"] .entry__name`, more),
    /** The names of what is selected, in the order of the list. */
    chosen: () => page.evaluate(() => [...document.querySelectorAll('.contents .entry.is-selected .entry__name')].map(e => e.textContent)),
    async enter (label, text, within = '.page__sheet') {
      await page.click(`${within} [role="spinbutton"][aria-label="${label}"]`)
      await page.type(String(text))
      await page.press('Enter')
    },
    async rename (ref, to) {
      await page.click(`[data-key="${ref}"] .entry__name`, { count: 2 })
      await page.waitFor('.line__input input')
      await page.type(to)
      await page.press('Enter')
      await page.waitFor(ref => !document.querySelector(`[data-key="${ref}"]`), { args: [ref], what: `the new name of ${ref}` })
    },
    async command (words) {
      await page.press('Control+k')
      await page.waitFor('.palette')
      await page.type(words)
      await page.press('Enter')
      await page.sleep(80)
    },
    /** From above, from the front, in perspective: with everything in view, and no field with the focus. */
    async view (name) {
      await page.click(word(name))
      await page.evaluate(() => document.activeElement?.blur())
      await page.press('Home')
      await page.sleep(500)
    },
    /** Where a point of the floor is in the window, seen from above: measured at two corners of the view. */
    async plan () {
      const box = await page.evaluate(() => { const r = document.querySelector('.plate__canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })
      const a = { x: Math.round(box.x + 90), y: Math.round(box.y + 60) }, c = { x: Math.round(box.x + box.w - 160), y: Math.round(box.y + box.h - 40) }
      const [xa, za] = await pointer(a), [xc, zc] = await pointer(c)
      return (x, z) => ({ x: Math.round(a.x + (x - xa) * (c.x - a.x) / (xc - xa)), y: Math.round(a.y + (z - za) * (c.y - a.y) / (zc - za)) })
    },
    async saved () {
      const file = path.join(page.filesDir, b.name)
      if (!fs.existsSync(file)) page.answerDialog(b.name)
      await page.press('Control+s')
      await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file', timeout: 10000 })
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    }
  }
  return b
}
