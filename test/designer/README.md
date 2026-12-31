# Visual scenarios of the scene designer (`test/designer`)

The scene designer ([docs/scene-designer.md](../../docs/scene-designer.md)) is an interface, so its tests have to look at it. A scenario uses the real page in a hidden Electron window, with real mouse, wheel and keyboard events, checks what a script can check, and saves screenshots for a person (or an agent) to look at.

```sh
npm run test:designer                                            # every scenario, into out/designer/<scenario>/
npm.cmd run test:designer -- task-worlds walk-task --theme dark      # some, with options of shoot.mjs
node test/designer/shoot.mjs <scenario.mjs> ... --out <folder>   # scenario files from anywhere
```

`run.mjs` starts one Vite server and runs six scenarios at a time, or as many as `--jobs` says; `--out DIR` puts the results elsewhere. `shoot.mjs` does the work of one or several scenario files:

| Option | Meaning |
|---|---|
| `--out DIR` | where screenshots and `results.json` go (one folder per scenario when there are several) |
| `--size 1600x1000`, `--scale 2` | window size in CSS pixels, device pixel ratio |
| `--theme light` or `dark` | what the system asks for (`prefers-color-scheme`) |
| `--files DIR` | copies DIR and gives the page the designer's file handlers (`electron/designer.cjs`) and those of the control window's list (`app-handlers.cjs`) on the copy, with scripted dialogs |
| `--url URL` | uses a running server instead of starting one on a free port |
| `--jobs 4`, `--timeout 60`, `--software-gl` | scenarios at the same time, seconds per scenario, SwiftShader instead of the GPU |
| `--keep` | keeps the browser profile of each scenario (`electron-userdata`, about 30 MB), which is deleted otherwise |

The exit code is 1 if a scenario failed: it threw, a check failed, the page logged an error to the console, or the renderer crashed. `results.json` has the checks, what the scenario logged, the console and the error; `error.png` shows the page at that moment. No window is ever shown, no fixed port is used and nothing is timed, so runs need no bench lock. The page is not reloaded when somebody saves a source file meanwhile.

## The scenarios

The first word of a name says what it is about:

| Name | About |
|---|---|
| `start-` | the first page: designs, mazes from their lengths, recent and unsaved work |
| `world-`, `look-` | list, data sheets and menus of the World workspace; materials, patterns, images, skies |
| `task-`, `file-` | the other two workspaces |
| `tools-` | drawing, moving and changing things in the 3D view |
| `view-` | the 3D view: camera, both looks, marks, speed, memory; the view cube, alone and in the whole program |
| `walk-` | walk mode, the walker, many trials at once |
| `shell-`, `parts-` | opening and saving; the basic parts and the keyboard |
| `break-` | ways to lose or damage work: small windows, full storage, moments that overtake each other |
| `import-` | mazes and experiments of a file in the stimulus window, and the short way from the designer into the list of the control window |

A file that begins with `_` is no scenario but something they share: `_hands.mjs` has fields, menus, HTML drag and drop and the saved file. The helpers of the tools are in `tools-select.mjs`.

Two pages show a part without the rest: `/test/designer/pages/viewport.html?maze=tMaze` the 3D view (`&view=`, `&shading=`, `&tool=`, `&select=`, `&theme=`; `window.lab` has the model, the view and its setup), `/test/ui/parts.html` every basic part of `src/ui` in every state.

## Writing a scenario

```js
export const options = { size: '1280x800' }   // options of shoot.mjs; those of the command line win

export default async ({ page, shot, check, sleep, log, dir }) => {
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('canvas')
  await page.click('.page__contents [data-key="object:stemLeft"]')
  await page.press('Delete')
  await page.press('Control+Z')
  check('the wall is back', (await page.count('[data-key="object:stemLeft"]')) === 1)
  await shot('after-undo')
}
```

- A target is a point `{ x, y }` in CSS pixels, a selector (its centre, or `at: [0.2, 0.5]` of its box), or `selector>>text=words`: the last of the elements that match the selector and contain the words. Name the thing itself (`button>>text=Save`), not a box around it. Actions wait up to 5 s for a selector to appear.
- `goto(route)` (a route of the app, or a page as above), `evaluate(fn, ...args)`, `waitFor(selector or fn, { args, timeout, what })`, `point(target)`, `move`, `click(target, { button, count, modifiers })`, `drag(from, to, { button, steps, modifiers, hold })` and `release()`, `press('Control+Shift+Z', { hold })`, `type(text)`, `wheel(target, deltaY)`, `resize(w, h)`, `text(selector)`, `count(selector)`; `webContents` for the rest. The page has a clipboard of its own, since the computer's belongs to whoever works at it; in a field, where the browser would use that one, `press()` refuses Ctrl with C, X or V.
- `page.answerDialog('lab/maze.experiment.json')` answers the next file dialog (a path in the copy of `--files`, `null` to cancel, a number for a message box); `await page.answered()` waits until it was asked for; `page.filesDir` is that copy.
- `shot(name, { clip })` saves `name.png`, whole or clipped to a selector or rectangle, as soon as the letters are there.

Look at the pictures: a scenario that only checks numbers misses what this harness is for.
