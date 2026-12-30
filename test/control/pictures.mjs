// Pictures of the control window in its states, and how they differ from others of the same names, such as those of a design or of an
// earlier version:
//
//   node test/control/pictures.mjs running no-samples --size 1024x768,1440x900 --theme light,dark
//   node test/control/pictures.mjs all --with <folder>
//
// A picture is called <state>-<theme>-<width>.png, with @2 behind the width at that scale. They go into out/control/pictures or to --out.
// With --with each is laid beside the one of the same name in that folder (<name>.beside.png: that one, this one, and where they differ),
// and the parts of the page that differ most are named. --part '.voice' --zoom 3 takes only this part of the page, enlarged. --live 2000 lets
// the time of a state go on for so many ms first. --audit says what is too faint, cut off, sticks out or lies over something else.
import path from 'node:path'
import { readArguments, runElectron } from './electron.mjs'
import { OUT } from './server.mjs'

const { given, theme, size, scale, out, with: other, live, part, zoom, audit } = readArguments(process.argv.slice(2), {
  theme: 'light', size: '1440x900', scale: '1', out: path.join(OUT, 'pictures'), with: '', live: '0', part: '', zoom: '1', audit: false
})
const isGood = await runElectron({
  what: 'pictures', states: given.length ? given.flatMap(one => one.split(',')) : ['idle', 'running', 'serial-closed'], themes: theme.split(','), sizes: size.split(',').map(one => one.split('x').map(Number)),
  scale: Number(scale), out: path.resolve(out), other: other && path.resolve(other), live: Number(live), part, zoom: Number(zoom), audit
})
process.exit(isGood ? 0 : 1)
