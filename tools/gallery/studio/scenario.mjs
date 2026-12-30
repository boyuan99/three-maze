// The scenario with which the designer's visual harness (test/designer/shoot.mjs) takes the photographs
// of the ready-made designs; tools/gallery/pictures.mjs starts it. GALLERY_JOBS names a JSON file:
// [{ id, picture, view }], the last two being the options of the design (../types.ts).
import fs from 'node:fs'
import path from 'node:path'

export default async ({ page, check, log, dir }) => {
  const jobs = JSON.parse(fs.readFileSync(process.env.GALLERY_JOBS, 'utf8'))
  await page.goto('/tools/gallery/studio/index.html')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 30_000, what: 'the studio' })
  for (const { id, ...kinds } of jobs) {
    for (const [kind, options] of Object.entries(kinds)) {
      try {
        const started = Date.now()
        const take = (what, id, options) => window.studio[what](id, options)
        const { data, bytes, quality } = await page.evaluate(take, kind, id, options)
        fs.writeFileSync(path.join(dir, `${id}.${kind}.webp`), Buffer.from(data, 'base64'))
        const size = `${Math.round(bytes / 1000)} KB at quality ${Math.round(100 * quality)}`
        log(`log ${id} ${kind}: ${size}, ${Date.now() - started} ms`)
      } catch (error) {
        check(`the ${kind} of ${id}`, false, String(error?.message ?? error))
      }
    }
  }
}
