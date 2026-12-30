// Files that are no experiment (yet), and text that is not readable (yet): whatever was typed is saved,
// asked about or kept, and a file whose signs nobody can tell is left alone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02')
export const options = { size: '1280x800', files: MAZE }

export default async ({ page, shot, check }) => {
  const at = name => path.join(page.filesDir, name)
  /** Waits until something is said at the bottom of the window. */
  const says = words => page.waitFor(
    text => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(text)),
    { args: [words], what: `the message "${words}"` }
  )
  const unsaved = async () => (await page.count('.file__unsaved')) === 1
  const text = () => page.evaluate(() => document.querySelector('.text__area').value)
  const open = async (name) => {
    page.answerDialog(name)
    await page.press('Control+o')
  }
  /** Types something at the beginning, behind the first bracket. */
  const write = async (words) => {
    await page.waitFor('.text__area')
    await page.evaluate(() => {
      const area = document.querySelector('.text__area')
      area.focus()
      area.setSelectionRange(1, 1)
    })
    await page.sleep(80)
    await page.type(words)
    await page.sleep(400)
  }
  const good = fs.readFileSync(at('Hallway02.experiment.json'), 'utf8').replace(/\r\n/g, '\n')
  await page.goto('/designer')
  await page.waitFor('.start')

  // As an editor on a Chinese computer may write text, and as PowerShell does
  const gbk = Buffer.from(good.replace(/"title": "[^"]*"/, '"title": "####"'), 'latin1')
  Buffer.from([0xc3, 0xd4, 0xb9, 0xac]).copy(gbk, gbk.indexOf('####'))
  fs.writeFileSync(at('gbk.experiment.json'), gbk)
  await open('gbk.experiment.json')
  await says('no text in UTF-8 or UTF-16')
  await page.press('Control+s')
  await page.sleep(200)
  check('a file whose signs nobody can tell stays as it was', gbk.equals(fs.readFileSync(at('gbk.experiment.json'))))
  const utf16 = Buffer.from(`\ufeff${good.replace(/"title": "[^"]*"/, '"title": "\u8ff7\u5bab"')}`, 'utf16le')
  fs.writeFileSync(at('utf16.experiment.json'), utf16)
  await open('utf16.experiment.json')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  check('one in UTF-16 is opened, and not changed by it', !await unsaved() && utf16.equals(fs.readFileSync(at('utf16.experiment.json'))))
  await page.press('Control+a')
  await page.press('ArrowRight')
  await page.press('Control+s')
  await says('Saved')
  const saved = JSON.parse(fs.readFileSync(at('utf16.experiment.json'), 'utf8')).meta.title
  check('and its signs are the same when it is saved', saved === '\u8ff7\u5bab', saved)

  // A comma is missing, and somebody writes on without putting it
  fs.writeFileSync(at('broken.experiment.json'), good.replace('"gravity",', '"gravity"'))
  await open('broken.experiment.json')
  await write(' "typed": 1,')
  check('what is typed in it is unsaved', await unsaved())
  const closed = await page.evaluate(() => [...document.querySelectorAll('.workspace')].map(button => button.disabled).join())
  check('no world is shown that is not in it', closed === 'true,true,false', closed)
  await shot('broken')
  await page.press('Control+s')
  await says('Saved')
  check('it is on the disk as it was typed', fs.readFileSync(at('broken.experiment.json'), 'utf8').startsWith('{ "typed": 1,'))
  check('and nothing is unsaved', !await unsaved())

  // Half a thought in an experiment that can be read: it is not in the file, and nobody may take it for saved
  await open('Hallway02.experiment.json')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  check('the text of the file before is not carried over', !await unsaved())
  await page.press('Alt+3')
  await write(' "half a thought"')
  check('half a thought is unsaved', await unsaved())
  await page.press('Control+s')
  await says('is not in it')
  check('the file keeps the last version that could be read', fs.readFileSync(at('Hallway02.experiment.json'), 'utf8') === good)
  await shot('half-a-thought')
  await open('broken.experiment.json')
  await page.waitFor('.dialog')
  await shot('give-it-up')
  await page.click('.dialog__foot .button>>text=Back to the text')
  await page.sleep(200)
  check('it is still there', (await text()).startsWith('{ "half a thought"'))

  // The computer goes away: it was backed up, and comes back
  await page.sleep(5500)
  await page.goto('/designer')
  await page.waitFor('.draft')
  await page.click('.draft .link')
  await page.waitFor('.text__area')
  await page.waitFor('.notice.is-bad')
  await shot('brought-back')
  check('after a crash it is there again', (await text()).startsWith('{ "half a thought"'))
  check('and still unsaved', await unsaved())
}
