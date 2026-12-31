'use strict'
// Draws src/ui/three-maze.svg, which the pages show, as the icon of the program in electron/: three-maze.png for macOS and
// Linux, and three-maze.ico, which has a picture of its own for each size that Windows shows, from the title bar to the
// desktop.
//
//   npx electron tools/assets/icon.cjs
const fs = require('fs')
const path = require('path')
const { app, BrowserWindow } = require('electron')

const ROOT = path.join(__dirname, '..', '..'), FILE = path.join(ROOT, 'electron', 'three-maze')
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

/** The file of an icon with these PNG pictures: a header, a line of 16 bytes for each, and then the pictures */
function icoOf (pictures) {
  const header = Buffer.alloc(6 + 16 * pictures.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pictures.length, 4)
  let offset = header.length
  for (const [i, { size, png }] of pictures.entries()) {
    const at = 6 + 16 * i
    header[at] = header[at + 1] = size % 256 // 0 stands for 256
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += png.length
  }
  return Buffer.concat([header, ...pictures.map(({ png }) => png)])
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('about:blank')
  const svg = `data:image/svg+xml;base64,${fs.readFileSync(path.join(ROOT, 'src', 'ui', 'three-maze.svg')).toString('base64')}`
  const draw = async (size) => Buffer.from(await window.webContents.executeJavaScript(`(async () => {
    const image = new Image(${size}, ${size}), canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} })
    image.src = ${JSON.stringify(svg)}
    await image.decode()
    canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
    return canvas.toDataURL('image/png').split(',')[1]
  })()`), 'base64')
  const pictures = []
  for (const size of SIZES) pictures.push({ size, png: await draw(size) })
  fs.writeFileSync(`${FILE}.ico`, icoOf(pictures))
  fs.writeFileSync(`${FILE}.png`, await draw(1024))
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
