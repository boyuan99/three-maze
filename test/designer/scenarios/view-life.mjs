// The 3D view comes and goes: opened and closed thirty times it leaves neither a buffer on the GPU nor a
// listener on the page. Used for long it does not grow. It survives the loss of the graphics context (a
// driver that restarts, a laptop that changes its GPU), another theme, another size and another display,
// each time with the same picture.

export const options = { size: '1600x1000' }

/** Runs in the page: from now on window.alive holds what every graphics context has, by its canvas. */
function countFromNow () {
  const gl = WebGL2RenderingContext.prototype
  window.alive = new Map()
  for (const kind of ['Buffer', 'Texture', 'Program', 'Shader', 'Framebuffer', 'Renderbuffer', 'VertexArray']) {
    for (const [name, by] of [[`create${kind}`, 1], [`delete${kind}`, -1]]) {
      const real = gl[name]
      gl[name] = function (...args) {
        if (by > 0 || args[0]) {
          const counts = window.alive.get(this.canvas) ?? {}
          counts[kind] = (counts[kind] ?? 0) + by
          window.alive.set(this.canvas, counts)
        }
        return real.apply(this, args)
      }
    }
  }
}

/** Runs in the page: opens and closes a view with everything on; what is left after each, and the listeners. */
async function openAndClose (times) {
  const { createViewport } = await import('/src/designer/viewport/index.ts')
  const { model, bench } = window.lab
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype
  const listening = new Map()
  const entry = (target, name, listener) => {
    if (!listening.has(target)) listening.set(target, new Map())
    listener.id ??= Math.random()
    return [listening.get(target), `${name} ${listener.id}`]
  }
  EventTarget.prototype.addEventListener = function (name, listener, options) {
    if (listener) {
      const [map, id] = entry(this ?? window, name, listener), forget = () => map.delete(id)
      map.set(id, name)
      if (options?.signal) add.call(options.signal, 'abort', forget)
      if (options?.once) add.call(this ?? window, name, forget)
    }
    return add.call(this, name, listener, options)
  }
  EventTarget.prototype.removeEventListener = function (name, listener, options) {
    if (listener) {
      const [map, id] = entry(this ?? window, name, listener)
      map.delete(id)
    }
    return remove.call(this, name, listener, options)
  }

  const nothing = () => {}
  const events = {
    onPointer: nothing, onView: nothing, onTool: nothing, onHint: nothing, onContextMenu: nothing,
    onNotify: nothing,
  }
  const frames = n => new Promise((resolve) => {
    const next = () => { if (n-- > 0) requestAnimationFrame(next); else resolve() }
    next()
  })
  const plate = document.createElement('div')
  plate.style.cssText = 'position:fixed;inset:0'
  document.querySelector('.designer').append(plate)
  const left = []
  model.doc.select(['object:stemLeft'])
  for (let i = 0; i < times; i++) {
    const canvas = document.createElement('canvas')
    const [labels, cube] = [document.createElement('div'), document.createElement('div')]
    for (const layer of [canvas, labels, cube]) layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
    plate.append(canvas, labels, cube)
    const state = {
      tool: 'select', view: 'perspective', shading: i % 2 ? 'stimulus' : 'studio', cutaway: true,
      snap: { ...bench.snap }, theme: 'light',
      overlays: Object.fromEntries(Object.keys(bench.overlays).map(name => [name, true])),
    }
    const view = createViewport({ canvas, labels, cube, model, state, events })
    await frames(3)
    view.setState({ ...state, shading: i % 2 ? 'studio' : 'stimulus', theme: 'dark' })
    await frames(2)
    view.setHover('zone:goalLeft')
    view.frame(['zone:goalLeft'])
    await frames(2)
    view.dispose()
    await frames(1)
    left.push({ nodes: labels.childElementCount + cube.childElementCount, ...window.alive.get(canvas) })
    for (const layer of [canvas, labels, cube]) layer.remove()
  }
  EventTarget.prototype.addEventListener = add
  EventTarget.prototype.removeEventListener = remove
  plate.remove()
  model.doc.select([])
  const listeners = [...listening].flatMap(([target, map]) =>
    [...map.values()].map(name => `${target.constructor.name} ${name}`))
  return { left, listeners }
}

/** Runs in the page: selects, drags, undoes and changes looks, views and tools; what the view has then. */
async function useForLong (rounds) {
  const { move } = await import('/src/designer/core/commands.ts')
  const { model, set } = window.lab
  const next = () => new Promise(done => requestAnimationFrame(done))
  const refs = ['object:stemLeft', 'zone:goalLeft', 'spawn:start', 'object:armsFloor', 'object:rightArmNear']
  for (let i = 0; i < rounds; i++) {
    model.doc.select(i % 4 === 3 ? refs.slice(0, 2) : [refs[i % refs.length]])
    await next()
    if (i % 3 === 0) {
      const gesture = model.doc.begin('Move')
      for (let k = 1; k < 4; k++) {
        gesture.update(draft => move(draft, ['object:stemLeft'], [k, 0, 0]))
        await next()
      }
      gesture.commit()
      model.doc.undo()
    }
    if (i % 10 === 0) set({ shading: 'stimulus', theme: i % 20 ? 'light' : 'dark' })
    if (i % 10 === 3) set({ shading: 'studio', view: 'top', tool: 'wall' })
    if (i % 10 === 6) set({ view: 'perspective', tool: 'select' })
    await next()
  }
  model.doc.select([])
  set({ shading: 'studio', view: 'perspective', theme: 'light', tool: 'select' })
  for (let i = 0; i < 30; i++) await next()
  return { ...window.alive.get(document.querySelector('#view')), nodes: document.querySelectorAll('*').length }
}

/** What the view draws now, without what is written over it, as numbers. */
async function look () {
  const canvas = document.querySelector('#view')
  window.lab.set({}) // asks for a picture, which is read as soon as it is there
  const image = await new Promise(done => requestAnimationFrame(() => done(createImageBitmap(canvas))))
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
  context.drawImage(image, 0, 0)
  window.looks ??= []
  window.looks.push(context.getImageData(0, 0, image.width, image.height))
  return window.looks.length - 1
}
/** How many pixels of two such pictures differ clearly. */
function differ (i, j) {
  const [a, b] = [window.looks[i], window.looks[j]]
  if (a.width !== b.width || a.height !== b.height) return -1
  let n = 0
  for (let k = 0; k < a.data.length; k += 4) {
    if (Math.max(...[0, 1, 2].map(c => Math.abs(a.data[k + c] - b.data[k + c]))) > 8) n++
  }
  return n
}

export default async ({ page, shot, check, log }) => {
  await page.goto('/test/designer/pages/viewport.html?maze=tMaze')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  await page.evaluate(countFromNow)
  const { left, listeners } = await page.evaluate(openAndClose, 30)
  // three.js makes four empty textures for each context, which go with the context
  const own = { Texture: 4 }
  const wrong = left.filter(counts => Object.entries(counts).some(([what, n]) => n !== (own[what] ?? 0)))
  log(`after the thirtieth: ${JSON.stringify(left.at(-1))}`)
  check('thirty views leave nothing on the GPU or in the page', left.length === 30 && !wrong.length, wrong)
  check('and no listener', listeners.length === 0, listeners)

  const early = await page.evaluate(useForLong, 30)
  const late = await page.evaluate(useForLong, 90)
  log(`after 30 and 120 rounds of work: ${JSON.stringify(early)} ${JSON.stringify(late)}`)
  const grown = Object.keys(late).filter(what => late[what] > early[what])
  check('a view that is used for long does not grow', grown.length === 0, [early, late])

  await page.sleep(300)
  const before = await page.evaluate(look)
  await page.evaluate(() => {
    const canvas = document.querySelector('#view')
    window.lose = canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
    window.lose.loseContext()
  })
  await page.sleep(200)
  await page.evaluate(() => { window.lab.set({ shading: 'stimulus' }); window.lab.set({ shading: 'studio' }) })
  await page.evaluate(() => window.lose.restoreContext())
  await page.sleep(400)
  await shot('context-back')
  const back = await page.evaluate(look)
  check(
    'the picture is back after the graphics context was lost',
    (await page.evaluate(differ, before, back)) === 0,
  )

  await page.evaluate(() => window.lab.set({ theme: 'dark' }))
  await page.sleep(100)
  const dark = await page.evaluate(look)
  check('another theme gives another picture', (await page.evaluate(differ, before, dark)) > 100000)
  await page.evaluate(() => window.lab.set({ theme: 'light' }))
  await page.sleep(100)
  check(
    'and the first theme the first picture',
    (await page.evaluate(differ, before, await page.evaluate(look))) === 0,
  )

  const camera = () => page.evaluate(() => window.lab.viewport.camera().position)
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 2)
  const standing = await camera()
  await page.resize(1100, 700)
  await shot('small')
  check(
    'a smaller plate still shows everything: the camera steps back or to the side',
    !near(standing, await camera()),
  )
  await page.resize(1600, 1000)
  // A window may come back a pixel smaller
  check('and comes back when the plate does', near(standing, await camera()))
  const again = await page.evaluate(look)

  // Another display: the same page at twice the pixels
  const { debugger: devtools } = page.webContents
  devtools.attach('1.3')
  const metrics = scale => devtools.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: 0, height: 0, deviceScaleFactor: scale, mobile: false,
  })
  const buffer = () => page.evaluate(() => { const c = document.querySelector('#view'); return [
    c.width / c.clientWidth, devicePixelRatio,
  ] })
  await metrics(3)
  await page.sleep(300)
  const [ratio, wanted] = await buffer()
  check(
    'a display with more pixels gets a sharper picture', wanted === 3 && Math.abs(ratio - 3) < 0.01,
    [ratio, wanted],
  )
  await devtools.sendCommand('Emulation.clearDeviceMetricsOverride')
  await page.sleep(300)
  devtools.detach()
  check(
    'and the first one the first picture',
    (await page.evaluate(differ, again, await page.evaluate(look))) === 0,
  )
}
