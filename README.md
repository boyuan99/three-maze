# Three-Maze

Virtual reality for head-fixed rodents: an animal runs on a treadmill, moves through a maze on a screen, and gets water where the experiment says so. Built with Electron, three.js, Rapier, Vue and a Python backend.

The repository holds two generations. **v0.3** runs the experiments today, with a treadmill sensor on a Teensy and a water valve on an NI-DAQ card. **v1** is being built beside it. It runs the experiments of the scene designer, with the same sensor and valve, but has not been tried at a rig yet. [Architecture](docs/architecture.md) says how both work, what v1 still needs, and what each folder holds.

- [Adding scenes and experiments](docs/adding-scenes-and-experiments.md): how to write a maze and a task, with an example to copy.
- [Running an experiment of v1](docs/running-v1-experiments.md): from the choice of the rig file to the data.
- [Documentation](docs/README.md): all other pages.

## Installation

The rig and the tests in CI run on Windows; macOS and Linux are possible for development, but not tested. Besides a graphics card with current drivers you need

- [Git](https://git-scm.com/downloads);
- [Node.js](https://nodejs.org/en) 22.12 or newer, an LTS version;
- [Python](https://www.python.org/downloads/) 3.11 to 3.14, 3.12 recommended, as the first `python` on the PATH (`python3` on macOS and Linux). `python --version` shows which one that is. The versions of the backend's packages that are used here do not exist for a newer one.

On Windows the commands of these pages are for PowerShell. A new Windows refuses `npm` and `npx` there ("running scripts is disabled on this system"): write `npm.cmd` and `npx.cmd`, or allow scripts for good with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

```bash
git clone https://github.com/boyuan99/three-maze.git
cd three-maze
npm install
```

`npm install` also creates the Python environment `.venv` and installs the backend's packages into it. If that part fails, it ends with a box "Python setup FAILED" that says what to do; `node setup/setup-python.js` then finishes it. npm counts known vulnerabilities at the end. Leave `npm audit fix` alone: with `--force` it changes the versions that are [pinned](#versions).

The Electron binary is downloaded the first time it is needed. `npx --no install-electron` downloads it right away, for example before the computer goes offline.

## Running

```bash
npm run rig            # for sessions: builds the pages, then starts the app
npm run electron:dev   # for work on the pages: an edit shows at once
```

It opens the control window, which stays with you. The animal sees the stimulus in a window of its own, on another screen if there is one, and nothing else is in it. *Stimulus* in the control window names that screen, and lets you choose another.

- **Experiments** lists the experiments, each with its maze. *Look* shows the maze from outside or from the start, in a window of its own, whose X closes only that. *Rehearse* runs the experiment without an animal and without the rig: a walker or your keys take the place of the ball, and water is only counted. *Run* starts a session, once you have said which animal it is with, or that it is to run without one. While that runs, the window shows how it goes and what the animal sees, and you can give water, put the animal back, pause, black out the picture, leave notes and end it. Its results then come in a window of their own, and the page is ready for the next animal.
- **Serial monitor** shows what a device on a serial port sends, such as the Teensy of the treadmill, and sends it a line. Before a session starts, the monitor gives it the port.
- **Valve test**, in the list of the experiments, opens the water valve by hand, once or in a series, while no session is on: to see whether it works, and to measure how much water a pulse gives ([how](docs/running-v1-experiments.md#testing-the-valve)).
- **Scene designer**, in a window of its own, is the editor in which experiments and mazes are made.

The keyboard button at the right end of the bar says which key does what. `npm run dev` serves the pages without Electron and the backend, at `http://localhost:5173`: to work on them, not to run experiments.

### Scene designer

One begins with a ready-made design, with a maze made from its lengths or with an empty world, and works on walls, patterns, skies, lights and zones, on the task, and on several worlds that change by a rule. One can walk through the result, or let an automatic walker run its trials. The designer saves an experiment file (`<name>.experiment.json`) with its images beside it. *Use it in the program* in its file menu puts the experiment on the list of the control window, for a session of v1, which runs the task and all worlds ([how, and what is missing for it](docs/running-v1-experiments.md)). *Use it with a Python experiment (v0.3)*, or *Import a maze* in that list, takes each world of such a file as a maze, without the task. [The guide](docs/scene-designer-guide.md) shows how to work with it, [the reference](docs/scene-designer.md) how it is built.

### Rig mode

`npm run rig` builds the renderer into `dist/` and starts Electron from the checkout, without `NODE_ENV=development`. Before a window opens, Electron reads `dist/` into memory and serves it from its main process on `127.0.0.1` (`electron/rigRenderer.cjs`), so a rebuild during a session changes nothing in its windows. The end-to-end bench builds and serves the pages in the same way. Without a build the app says so and quits. It runs once at a time: a second start only brings the window of the first to the front.

The port is 8785, or `THREEMAZE_RIG_PORT`. It is fixed, because the pages keep how you have arranged them under this address; if it is taken, the app uses another one and logs a warning.

The record of a v1 session names the build that it ran, if whoever started it says so (`build` in [session.json](docs/data-format-v1.md#10-sessionjson)), by the dist hash: the SHA-256 of a list with one line `<SHA-256 of the file>  <path>` for each file of `dist/`, sorted by path. It depends on the paths and bytes only.

What stands behind `--` goes to Electron. `npm.cmd run rig -- --gate` also records what the computer did while the frames were drawn: [gate mode](docs/gate-mode.md). Options behind `--` need `npm.cmd` in PowerShell, here and in the other commands of these pages: plain `npm` keeps them for itself there, and says so only in a warning. The commands for a visit to the rig are in [rig tools](docs/rig-tools.md).

### Where the app keeps its files

The data of a session go to the folder that is chosen beside **Data** on the page of any experiment, for all of them; without a choice to the one that the experiment names, `three-maze-data` in your user folder by default, or for v1 to that of the rig file. The app's own files are in `%APPDATA%\three-maze` (macOS `~/Library/Application Support/three-maze`, Linux `~/.config/three-maze`): `customScenes.json` and `controlFiles.json` with the imported mazes and the experiments chosen for them, `mazeFolders.json`, `sessions/` with a record of every session and rehearsal, in a file for each month, `controlWindow.json` with the place of the control window and the choice of light or dark, `lookWindow.json` and `resultsWindow.json` with those of the window of Look and of that of the results, `displayPreference.json` with the screen of the stimulus, `rigChoice.json` with the folder of the data, the port of the ball and the output of the valve that were chosen for this computer, `rigFile.json` and `designs.json` with the paths of v1's rig file and of its added experiments, `animals.json` with the animals of all sessions as they were described the last time, `valveTest.json` with what was typed and weighed in a test of the valve, and `thumbnails/`, the pictures of the list. If one of the JSON files is damaged, the app begins a new one and keeps the old one beside it with the ending `.broken`. `sessions.json`, in which earlier versions had the last 200 records, is taken over and stays as it is. The scene designer has `designerDrafts/` there, with work that was not saved, and `designerRecent.json`, its list of recent files.

A session of v1 is a folder of text files, in the `dataRoot` of the rig file ([data format](docs/data-format-v1.md)). `npm run session:example` makes one without a rig, in a minute. `npm run replay -- <session folder>` runs a session again from its folder, and says whether everything in it comes out as it was recorded.

## Tests

```bash
npm test                          # unit tests (Vitest), about a minute
npm run typecheck                 # TypeScript
.venv/Scripts/python -m pytest    # backend tests, 3 minutes; with -n 4 --dist loadgroup under a minute
npm run check:maze                # every mistake in the mazes of public/mazes
npm run dry-run -- <file>         # an experiment file without a window or a rig: its mistakes, and what comes of 100 trials, in seconds
npm run test:e2e                  # v0.3 and v1 with a simulated rig, and the whole program with its windows, unseen; Windows only, 5 minutes
npm run test:designer             # the scene designer in hidden windows, with pictures of every step, 6 minutes
npm run test:render               # draws every maze in Electron, about 75 s
node test/render/sameLook.mjs     # the experiments of v0.3 and their new versions look the same, half a minute
node test/control/hands.mjs       # works the control window with real keys and presses, hidden
node test/scenes/smoke.mjs        # eight v1 sessions in hidden windows, 2.5 minutes
npm run test:motion               # the full suite of v1's mover, 2.5 minutes with 12 workers
npm run test:stall                # v1's frame timing under load, by hand, 6 minutes
```

The times are from a PC with 32 processor threads; with 8, `npm test` takes 3 to 4 minutes. On macOS and Linux the Python of the environment is `.venv/bin/python`. No test needs a Teensy, an NI-DAQ device or a `D:` drive. Close three-maze before the backend tests and the bench: they need its port 8765, and pytest skips some tests while it is taken. More about each: [test/e2e](test/e2e/README.md), [test/control](test/control/README.md), [test/designer](test/designer/README.md), [test/render](test/render/README.md), [test/motion](test/motion/README.md), [test/perf/stall](test/perf/stall/README.md).

GitHub Actions ([ci.yml](.github/workflows/ci.yml)) runs the unit tests, the type check, `npm run build`, the backend tests and, if v1's motion code changed, the motion suite, on Windows, for every pull request and every push to `main`. It runs the end-to-end bench only when started by hand (Actions > CI > Run workflow).

`npm.cmd run electron:build -- --dir` checks that the app can be packaged, into `release/win-unpacked/`. The package has no Python, backend or experiments, so it cannot run a session.

## Versions

What can change what the animal sees or how it moves is pinned to exact versions: Electron, three.js, Rapier, the backend's packages (`requirements.txt`), and Ajv, which decides which messages of the [link protocol](protocol/v1/SPEC.md) are accepted. Other packages have version ranges, and `package-lock.json` records what is installed. Dependabot proposes updates once a month; the pinned packages stay as they are while data for a paper are collected ([ADR-0004](docs/adr/0004-dependency-versions.md)).

## Troubleshooting

- **A port is taken.** The app uses 8765 (backend), 8785 (rig mode) and 5173 (`npm run dev` and `electron:dev`). `netstat -ano | findstr :8765` shows who listens there, with the process id in the last column, and `taskkill /PID <id> /F` ends it. Never end a backend during a session: the app stops it in a way that closes the valve.
- **Electron stops with `does not provide an export named 'BrowserWindow'`.** The variable `ELECTRON_RUN_AS_NODE` is set in this terminal. Remove it: `Remove-Item Env:ELECTRON_RUN_AS_NODE` in PowerShell.
- **A session does not do what it should.** See [what goes wrong most often](docs/adding-scenes-and-experiments.md#what-goes-wrong-most-often).
