# The control window in every state (`test/control`)

The real control window (`src/control/`) with its real stores, on a pretended PC: a stand-in for `window.electron` and for the backend plays sessions with everything that can go wrong. No window is ever shown, no port is opened, and nothing is written outside `out/control/`, which git ignores.

```sh
node test/control/server.mjs                                  # leave it running: then a state takes about half a second
node test/control/pictures.mjs running no-samples             # pictures into out/control/pictures/
node test/control/hands.mjs                                   # works the page with real keys and presses
```

## Looking at it

`server.mjs` says the address of a list of all states. A state goes on living from its moment, and everything in it can be pressed. `page.html#state=running&theme=dark&still` is one of them; `still` lets its time stand, as in the pictures. Without a state the window begins at rest and keeps what one chooses.

## Pictures

| Option of `pictures.mjs` | Meaning |
|---|---|
| `running,paused` or `all` | the states |
| `--size 1024x768,1440x900`, `--theme light,dark`, `--scale 2` | each of them for each state |
| `--with FOLDER` | lays each picture beside the one of the same name in another folder (`<name>.beside.png`: that one, this one, where they differ), and says how much differs and in which parts of the page. For a design, or for the pictures of before a change |
| `--part '.voice' --zoom 3` | only this part of the page, enlarged |
| `--audit` | says what is too faint, cut off, sticks out, or lies over something else (`audit.js`) |
| `--live 2000` | lets the state go on for so many ms first |
| `--out FOLDER` | instead of `out/control/pictures/` |

The exit code is 1 if a page logged an error, or if a state could not be made: something that it presses is not there.

## Working the page

`hands.mjs` runs what the files in `hands/` say, each file in four windows at the same time (`--windows 1` on a PC that is busy); `node test/control/hands.mjs valve` only parts and files with this word in their names. A file exports its parts by their names:

```js
export default {
  async 'a pause' ({ open, key, press, text, check }) {
    await open('running')
    await key('p')
    check('it is held', await text('.voice__state'), /^Paused for/)
    await press('[data-key="pause"]')
  }
}
```

The helpers are in `electronHands.cjs`: `open(state)`, `text`, `has`, `count`, `value` of a selector, `focused()`, `state('session.status.trials')` for anything of `control`, `view`, `session`, `world` and `backend`; `press(selector, { times, gap, from, button })`, `move`, `key('g', ['control'], { times, gap, from })`, `hold`, `write(words)`, `wait(ms)`, `later(seconds)`, `check(what, got, wanted)`. An error in the console of the page is a failed check, unless it is forgiven with `forgive(/words/)`.

No check hangs on how busy the PC is: the time of the page goes on only while a step waits for it, such as `wait`, or `run` until its promise is kept. What the page has to draw or to load first is waited for with `until(selector)`. And presses that are made `times` over are `gap` ms apart by the time that they bear, however late they arrive.

## A new state

The states are in `states/`, in the file of the page that they are about. A state is a function of the pretended PC (`world`) before the page is opened, and of what happens then (`then`): `running(1458, { faults: { goneFrom: 1454 } })` is a session of 24 minutes of which nothing is heard since 4 seconds. `standIn/session.ts` lists the faults.

The window of Look (`src/control/look/`) has states of its own: `then` presses Look, and `look` is what a person does in the window that is there then, in the place of the control window. It is the same with the window of the results (`src/control/results/`): `then` ends a session or opens one of the list, and `results` is what a person does there (`states/play.ts`). Its pictures are best taken in its own sizes: `--size 1240x860,720x480`. In the hands `results()` goes over into it, and `world.results` has what it was given.

What waits for a file or for its first picture says so with `aria-busy="true"`: a state counts as ready when nothing on the page is busy any more, and a pretended session that starts goes on only then, as if everything were there at once.

A session of v1 is `runningV1(1458, { name: 't-maze-alternation', animal: 'M0417', script: [[552, { reward: { durationMs: 60 } }]], faults: { mostMs: 6000 } })` (`states/v1.ts`): an experiment of `public/experiments`, whose task and worlds are those of the file. `standIn/sessionV1.ts` lists what can go wrong with one.

- `standIn/clock.ts`: the time of day of the page. A session is played to its moment at once, with every alarm at its second.
- `standIn/session.ts`, `standIn/animal.ts`: ball, valve, data file and stimulus of a session, always the same for one seed; `standIn/backend.ts`: its messages. Two tests in `test/frontend/control/` hold it to the real one: `standIn.test.ts` to what `docs/operator-console.md` says, `withBackend.test.ts` to what the backend does.
- `standIn/sessionV1.ts`: a session of v1. An animal that knows the task runs through the code of the motion worker, and with `rehearsal: true` the walker of a rehearsal does, or the keys; ball, valve, files and stimulus are pretended. `standIn/runtime.ts` tells it as a rig runtime does, and `standIn/designs.ts` is what the main process does with one. `standInV1.test.ts` holds its messages to the schemas of the link, and `withRuntime.test.ts` every field of them to those that the real runtime tells.
- `standIn/device.ts`: what is on the port of the serial monitor: how fast it writes, what, and until when.
- `standIn/valve.ts`: the valve while somebody tests it (`world.valve`): how long its pulses are, that it cannot be opened, that its program dies. The states with it are in `states/valve.ts`, and `hands/valve.mjs` works the page.
- `standIn/choice.ts`: what is chosen for the pretended PC in the place of the port, the output and the folder of the files (`world.choice`), and what comes of it on a rig. The hands in `hands/choice.mjs` work it.
- `standIn/beforeV1.ts`: what the main process knows before a session of v1: rig files with everything that can be wrong with one, animals, and experiments of the scene designer that lie elsewhere. The states with them are in `states/restV1.ts`.
- `standIn/world.ts`: the folders, the screens and `window.electron`; `standIn/experiments.ts`, `standIn/records.ts`, `standIn/rig.ts` and `mazes/`: what there is.
