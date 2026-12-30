// Ready-made designs for the start screen's scenarios (test/designer/scenarios/start-*.mjs), served in
// place of public/experiments, so that a scenario does not depend on which designs are shipped: the
// experiment files are made in the page by the generators, the pictures are drawn as SVG.
const SAMPLES = [
  { id: 'alternation', maze: 'tMaze', title: 'T-maze alternation', lead: 'The animal turns to the side it did not choose last.', family: 'Choices', words: ['memory'] },
  { id: 'hallway', maze: 'linearTrack', title: 'Hallway with two rewards', lead: 'It runs back and forth between two blue ends.', family: 'Tracks', words: ['place cells'] },
  { id: 'arms', maze: 'radialArm', title: 'Eight arms', lead: 'Every arm holds one reward per round.', family: 'Mazes', words: ['memory', 'foraging'], worlds: 3, switching: 'after 5 rewards in a row' },
]

const picture = (color, words) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600"><rect width="960" height="600" fill="${color}"/>`
  + `<text x="480" y="320" font-size="48" text-anchor="middle" fill="#888">${words}</text></svg>`

/** Serves `count` designs; call it after the first page has loaded, then load the page again. */
export async function serveSamples (page, count) {
  // Not at the top: test/designer/run.mjs loads the scenarios in Node, where there is no Electron
  const { net } = await import('electron')
  const files = await page.evaluate(async (mazes) => {
    const { generateExperiment } = await import('/src/designer/generators/index.ts')
    const { formatExperiment } = await import('/src/experiment/index.ts')
    return Object.fromEntries(mazes.map(maze => [maze, formatExperiment(generateExperiment(maze))]))
  }, SAMPLES.map(sample => sample.maze))
  const designs = Array.from({ length: count }, (_, i) => {
    const sample = SAMPLES[i % SAMPLES.length], again = Math.floor(i / SAMPLES.length)
    return {
      worlds: 1, switching: null, ...sample, id: `${sample.id}${again || ''}`, title: again ? `${sample.title} ${again + 1}` : sample.title,
      about: `Good for ${sample.words.join(' and ')}.`, size: [90, 110],
      file: `/experiments/${sample.maze}.experiment.json`, picture: `/experiments/${sample.id}-picture.svg`, view: `/experiments/${sample.id}-view.svg`, plan: '',
    }
  })
  const answer = (body, type) => new Response(body, { headers: { 'content-type': type } })
  await page.webContents.session.protocol.handle('http', (request) => {
    const name = /^\/experiments\/(.+)$/.exec(new URL(request.url).pathname)?.[1]
    if (!name) return net.fetch(request, { bypassCustomProtocolHandlers: true })
    if (name === 'index.json') return answer(JSON.stringify(designs), 'application/json')
    const maze = name.replace('.experiment.json', '')
    if (files[maze]) return answer(files[maze], 'application/json')
    return answer(picture(name.includes('view') ? '#222222' : '#dddddd', name), 'image/svg+xml')
  })
}
