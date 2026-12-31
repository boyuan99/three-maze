# Hardware-free end-to-end bench (`test/e2e`)

Runs the real three-maze renderer scene and the real Python backend together, without a Teensy, an
NI-DAQ device or a `D:` drive, and without a visible window. A simulated rig stands in for the
devices; the Electron, renderer, backend and experiment code are the repository's own.

This is the step-0 test bench (ADR-0001 follow-up, ADR-0003 follow-up "commit the step-0 test
bench"), brought into the repository. It runs on Windows only.

```sh
npm run test:e2e                         # = node test/e2e/run.mjs: sim, s1, s2, lifecycle, lifecycle_v1, designer, window, look, v1, chosen, valve, mouse
node test/e2e/run.mjs --only s1,lifecycle
node test/e2e/designer/start.mjs         # the designer scenario alone: no venv, no lock, no fixed port
node test/e2e/designer/start.mjs --window   # the window scenario alone: no lock, no fixed port
node test/e2e/designer/start.mjs --look     # the look scenario alone: the same
node test/e2e/designer/start.mjs --v1       # the v1 scenario alone: the same
node test/e2e/designer/start.mjs --chosen   # the chosen scenario alone: the same
node test/e2e/designer/start.mjs --valve    # the valve scenario alone: the same
node test/e2e/designer/start.mjs --mouse    # the mouse scenario alone: the same
node test/e2e/run.mjs --only all         # also rehearsal, close, blank, crash, gate, t35
node test/e2e/run.mjs --list
```

## What it checks

| Scenario | Default | What happens | Checks |
|---|---|---|---|
| `sim` | yes | Self-test of the simulated rig, without the backend: 20 cases, each in its own `python.exe`/`pythonw.exe` process | serial stream format and rate, missing/busy/silent COM port errors as pyserial reports them, DAQ errors and close semantics, `D:\three-maze-data` redirect, missing `D:`, the rig fails closed (exit 86) when misconfigured (also in v1 mode); the legacy stream at 250 and 1,000 Hz and with x, y, theta and lick values from a trajectory; device protocol v1 at 20, 250 and 1,000 Hz (the conformance checker finds no broken rule, every window one period, pulses answered) and every fault type at 250 Hz (each logged with its sample number and seen by the checker where it should be) |
| `s1` | yes | `hallway04_experiment.py` in the Hallway04 scene with a simulated Teensy (20 Hz, constant running) and NI-DAQ, and with an animal that somebody has named; then the app quits (`app.quit()`) | backend started detached under `pythonw.exe` with a stdin pipe; the rig is active in the backend; registration OK and `experiment_start` sent after it; scene rendered (`PythonCustomScene`) and nothing else in the window (`nothing_but_the_stimulus_in_the_page`, `upper_right_corner_shows_the_maze`), see below; closed loop (serial samples reach the renderer without gaps, positions advance); at least 2 trials, and trials = rewards = DAQ pulses = trial-end rows of the data file, each reward following its own trial end (`trials_and_rewards_match`: only the final trial may lack its reward, and only if it ended less than 1 s before the quit); every pulse ends at 0 V and the DAQ task is closed at 0 V; serial port closed; data file complete (well-formed rows, CRLF, at most 3 samples short of the last sample read) and closed by the backend; the data file begins with the first sample that the window answers, once its experiment is registered (`data_rows_session_start`), and has one row for each from there on (`data_rows_one_per_sample`), no sample lost in the renderer (`data_rows_reset_frame_loss`, `data_rows_overwritten_between_frames`), and every row except the reset rows logged by a `position_update` the renderer sent (`data_rows_match_position_updates`), see below; renderer-status sidecar written; all that was said of the animal is once in the record beside the data file, the program hears once that it has run, and no log has anything of it (`animal_is_recorded_beside_the_data_and_in_no_log`); graceful quit (shutdown requested, cleanup complete, backend exited before Electron, no stop timeout, no watchdog); no traceback or error in backend, renderer or main process |
| `s2` | yes | Same, but COM3 does not exist | registration fails with the port error; the error overlay ("Failed to load experiment: could not open port 'COM3' ...") is shown, with a mouse pointer; no `experiment_start`; no pulse, no data rows; the animal counts as none that has run; only the expected errors; graceful quit |
| `lifecycle` | yes | Five Electron runs of `lifecycle/harness.cjs` with the real `getBackendLaunch`, `stopPythonBackend` and `before-quit` code of `electron/main.js` and the real `BackendServer` (with a fake experiment) | `quit`: graceful stop, backend exits before Electron. `double`: a second `app.quit()` during the stop is deferred, one terminate only. `crash`: Electron killed, the detached `pythonw` backend cleans up by itself within 3 s. `crash_hang`: cleanup hangs, the watchdog ends the backend 10 s after the pipe broke (exit code 1). `quit_hang`: cleanup hangs, `stopPythonBackend` kills the backend after 4 s (kill path) |
| `lifecycle_v1` | yes | The same five Electron runs against the v1 rig runtime (`threemaze/runtime/process.py`, plan item DPR-06c) instead of the step-0 backend: `lifecycle/child_runtime.py` runs a session on the simulated rig (`rigs/sim.json`, no motion worker), started as soon as it is armed, recording into `<case>/data/lifecycle`; the harness quits or crashes once the session runs | the five cases' checks as in `lifecycle`, with the end of the session as the cleanup; and `port_report` (the runtime reported 8795, the port it bound), `session_files_whole` (every table and log of the session folder exists and ends with a whole line, and `samples.tsv` has rows). `quit`, `double`: `session_complete` (session.json complete, the recorder's files closed without errors). `crash`: `session_aborted_and_closed` (aborted because the pipe broke, files closed). `crash_hang`, `quit_hang`: `session_left_running` (the record says running, so the next session on the data root marks it crashed) |
| `designer` | yes | The scene designer in the real program (`electron/main.js` from its first line on, in rig mode, windows offscreen, dialogs answered by the scenario, a stand-in for the backend): opened from the control window's navigation bar, a wall of a ready-made maze made 18 cm high, saved into a folder with a Chinese name, closed, opened again from the list of recent files, and from the control window once more in walk mode; light and dark chosen in either window; its view turned without a pause, alone and beside a scene window; then its renderer is crashed with unsaved work, and both windows are closed, the control window first | the window comes when its page is there, not before, and once; the control window loads nothing of the designer; the saved file differs from the ready-made one in that height and in nothing else, its images lie beside it and no unfinished file; it opens again with the change and its images; what is chosen of light and dark in one window holds in the other, and walk mode stays dark; every button in the page's title bar takes the mouse instead of moving the window; the size of the designer's interface does not reach the other windows (Chromium zooms all pages of an origin together, the stimulus included); beside a scene window the 3D view is drawn at most some 20 times a second; no address and no `window.open` leads out of the window; after the crash the work comes back, still unsaved, and after a second crash again; closing in the middle of typing asks about it; Cancel keeps the window; Escape closes nothing; the designer stays when the control window is gone, and the program quits with it; work given up is kept nowhere; the backend is told to stop; exit code 0, no console error in a page |
| `window` | yes | The control window and the stimulus window in the real program, which runs in rig mode on a desktop of its own (`lib/own_desktop.py`): its windows are really shown there, one of them has the keyboard, and nobody sees them. The backend is a stand-in that turns every page away; before its X is pressed, the page of the control window is told that a session runs. The program is started twice with the same user-data folder | first start: the window opens in the middle of the main screen, at least 960 x 600, the system's buttons over the page's bar; the page and every other one follow the theme; two starts of a session in a row open one window, which is told apart from what the second asked for; the stimulus is full screen on the screen that the control window is not on, the control window has the keyboard again, and the stimulus is drawn as fast without it as with it (the facts line has both rates); Ctrl + R, W, +, -, 0, M, F5, F11 and Alt + F act without a session and do nothing in either window during one; no address and no `window.open` leads the control window away; its page is crashed and is there again at once; the X and Alt + F4 (as Windows sends it, `lib/alt_f4.py`) ask the page, and after 2 s the main process asks for a page that is dead or hangs; the session goes on through all of it; on one screen the page hears when its window hides the stimulus or that is minimised, and can bring it to the front; Alt + F4 closes the stimulus without a question; the program started once more ends at once, and the window of the first comes to the front; a rehearsal that is deleted has its files in the recycle bin of Windows, one of v1 its folder, from which the scenario then removes these and no others, and one whose file another program has open stays with its record. Second start: the window is where it was and as large, with its theme and the record of the session, and a stimulus does not go to a screen that is gone. Both: exit code 0, no console error in a page |
| `look` | yes | The window of Look in the real program, on a desktop of its own as in `window`. Somebody presses Look in the control window, for a maze, for an experiment of v1 and for one from a folder with a Chinese name, closes it with Escape, its X and Alt + F4, and leaves it open while a session begins, while a rehearsal begins, and when the control window is closed. The program is started twice with the same user-data folder; the second time it is quit with the window open | an ordinary window with a title that names what is looked at, on the screen of the control window, which stays as it is and is not hidden; the maze and each world are really drawn (the picture of the window is not empty, and is another one from another place or in another world); something else comes in the same window, and so does the same maze with other images; it is as sharp on a screen of another scale; its page has no Node, opens nothing, learns no token and leads nowhere; light and dark as the control window; it is gone before the window of a session or a rehearsal is made, and does not open beside one; it closes alone, gives the keyboard back to the control window, and goes with the program; its place is the same the next time and after a new start. Both: exit code 0, no console error in a page |
| `v1` | yes | Sessions of v1 in the real program, on a desktop of its own as in `window`. The rig is the simulated one of `rigs/sim.json`; the rig runtime, the stimulus window, its motion worker and the picture are the program's own. The program is started three times with the same user-data folder. First start: somebody presses Run without a rig file, rehearses on the page instead, and presses Run with a broken one and with the simulated rig, flushes the line of its valve, and answers the question about the frame clock with no at first and with yes then; `three-rooms`, whose end is set to 15 s, runs to it with an animal whose name no file could have; the screen of the animal is looked at after that, and given free; on the page itself an animal is typed, a start fails because of the frame clock, and runs with a press on what is offered then; other sessions are ended over the link with the operator's token, by Alt + F4 on the stimulus and by minimising it; an experiment from a folder with a Chinese name comes to the list, is refused while it has a mistake and while its animal has no floor to start on, and runs; the control window is closed meanwhile. Second start: the program is killed in the middle of a session. Third start: it quits in the middle of one | nothing starts without a rig file that can be used, and the answer names its mistakes and their places; no sample is taken before a person has allowed the failed frame clock, and the record says that; the stimulus is full screen on the screen that the control window is not on, which keeps the keyboard; the operator's token and what was said of the animal are on no command line, in no address and in no log, and nothing is left of the file that told it; the valve is never open for a flush and a session at once; the screen of the animal is black as a whole after a session, and that counts as none; one pose for every sample, a trial in each of the three worlds and frames of each; the record has the animal as it was typed, the displays and the graphics card of the computer, the experiment, the build and the picture's settings from the rig file; every session has the status and the reason in its record that its end is to give, its runtime has gone, and so has its window; the rig file and the added experiment are there after a new start; a rehearsal runs with no rig file and with one whose port and card are not there, of which nothing is opened: its walker earns rewards, the keys take the animal from it, its data lie in the folder `rehearsals`, the list has it, its results come in a window of their own, and the screen of the animal is not black after it; the walk of the scene designer opens from the menu. All but the killed one: exit code 0; no console error in a page |
| `chosen` | yes | A PC with another port, card and drive than the files name, in the real program, on a desktop of its own as in `window`. Backend and rig runtime are the program's own; the Teensy and the card are the simulated ones, and there is no `D:`. On the page of `hallway04` another folder is chosen in the dialog, `COM12` and `Dev2/ao1` are typed, and a session of v0.3 gives a reward; then come a rehearsal, a flush and a session of v1 with a rig file whose drive is not there either. The results of each come in their window: a note is written there, the window is closed and opened again from the list of sessions, a rehearsal begins with it open, and the control window is closed beside it. The program is started twice with the same user-data folder | the page says that no data can be written, and no longer once the folder is chosen; nothing is opened before a start, and nothing can be chosen during one; by the logs of the simulated rig every session and the flush have opened the chosen port and output and no others, and the rehearsal neither; the data of all of them lie in the chosen folder; `session.json` has what held and what the file has (`rig.replaced`), and the rig file and its copy are as they were; the choice is there at the second start, is marked on the page, and one of the three goes back to the file. Of the results: they come by themselves in an ordinary window on the screen of the control window, which keeps the keyboard and is at rest; they have the trials with their ways; their page has no Node, no way to the records or to the valve, and leads nowhere; its X and Escape close it alone, and a note that is being typed is kept; a press on the line of the session opens it again with all of it; it is gone before the window of the rehearsal is made, and that of the rehearsal comes at the same place; it goes with the control window |
| `valve` | yes | A person tests the valve on its page, in the real program, on a desktop of its own as in `window`. The card is the simulated one. One pulse, pressed three times by an impatient hand; a series of 20, whose water is weighed; pulses of 10 s that are ended by Stop, by Escape and by leaving the page; one whose program is killed, and another one of which the card is gone, too; a voltage that the card does not give; another output, which is then taken for all experiments. The first start is quit in the middle of a pulse, the window of the second one is closed in the middle of another, and that of the third as well, whose program and card are gone | by the voltages that the card was given, and not by what the page says: nothing opens before somebody has said that no animal is there; the output is closed before it opens for the first time; three quick presses give one pulse, and a series as many as were asked for, none too soon; the valve closes at once each time, also after the kill, when another program closes it, and before the program ends; if that one finds no card the page has the alarm of the valve that may be open, and without a window a message of the program has it, for which the quit waits; no session, rehearsal, flush or other output while it is tested; the page says how long the valve really was open; nothing is recorded; the fields and the point are there at the second start, and nobody has said anything of an animal |
| `mouse` | yes | A person at the stimulus window of a rehearsal, in the real program, on a desktop of its own as in `window`: `hallway04` of v0.3 and then of v1. A click takes the pointer from the walker; twenty single moves of 60 pixels, a flick of 1,000 in some 45 ms, an arrow, a turn with `W` right behind it, twelve taps on `W` and `S`, Escape, and a run to the end of a trial | by the headings that the graphics card is told, frame by frame (`mouse/watchPage.cjs`): each move is seen in the next frame, by just its angle, and the picture goes nowhere else before or after; the arrow turns at its 120 degrees a second in every frame; the animal goes where one looks, to within a degree; nothing is seen of letting the pointer go; at the start of the next trial its heading holds at once, and the mouse goes on from there; the record has the heading after the flick at most 4 samples after the one before it, and the frame log of v1 marks the frames in which the picture was ahead. The facts line has the times |
| `rehearsal` | no | `hallway04_experiment.py` opened as a rehearsal (`backend/src/rehearsal.py`) on a rig that has neither COM3 nor an NI-DAQ (15 s): the key W, pressed through the DevTools protocol, runs the animal to a reward; 1.5 s later the arrow to the left turns it for 0.2 s; then a second client, in the place of the control window, switches the walker on, which runs to two more | the rig was asked for neither a port nor a DAQ task, and nidaqmx was not even loaded; every line that the experiment logs carries `[rehearsal_hallway04_experiment]`, and the title of the window says it too; the page sent `drive` while W was down and once after, and then the animal stood still at the start until the walker began; the arrow turned it to the left there, by the heading in the page's `position_update`; at least 3 trials, and trials = rewards = pulses noted by the dry valve = trial-end rows of the data file = the totals at the end; the data file and its sidecar lie in `three-maze-data/rehearsals/` under names that begin with `rehearsal_`, and nothing beside it; the data-row checks of S1, with their known failures; graceful quit; no error |
| `close` | no | S1, quit by closing the scene window (`window-all-closed`) | as S1, at least 1 trial; the data file may end up to 10 samples short, because the rows stop with the page, before the backend stops reading |
| `blank` | no | S1 for 18 s, with the stimulus blanked from 7 s to 14 s: the harness connects to the backend as the control window does, observes, and sends the operator's step `display` (`docs/operator-console.md`). The maze has a sky here, because three.js then leaves white behind as the colour that it clears to | as S1, at least 1 trial, and: the backend has done both steps (`operator_steps_done`); black after at most 0.5 s and in every pixel, the maze again as fast (`blanked_picture_is_black`); meanwhile the page answers the samples as at other times, and its frame clock, which reports every 300 frames, reports the same frame rate (`session_goes_on_while_blanked`; software rendering draws too few frames to be sure of a report) |
| `crash` | no | S1, Electron's main process killed at 18 s (like `taskkill /F` without `/T`) | nothing but the stimulus in the window, as in S1; the backend exits by itself within 3 s; pulses end at 0 V, DAQ and serial port closed, data file complete with one row per sample (the five data-row checks), all from the rig's own logs |
| `t35` | no | Opening COM3 blocks 35 s, so registration outlasts the renderer's 30 s timeout | timeout overlay; the late registration is stopped (`experiment_stop`), serial, DAQ and data file released before the quit; no pulse |
| `gate` | no | S1 in gate mode (plan item REN-14): `main.js`'s `startGateMode` records the gate bundle into `<scenario>/gate/` (`electron/gateMode.cjs`, `docs/gate-mode.md`). The facts line says what a frame costs the scene window's main thread and the GPU process, which draws for all windows: the time of their tasks per frame, the median over the seconds of the scene | S1's checks, and: the trace is written, parses (read event by event, so a trace too large for one string, from a few minutes of scene on, is read too), and its buffer was not full (`gate_trace_written`); it holds the scene renderer's main-thread tasks (`gate_trace_has_renderer_main_thread_tasks`: on the thread `CrRendererMain` of the scene window's renderer process, at least 10 tasks and 10 animation frames per second of the scene, over at least 80 % of it); the process events in order, without a crashed or unresponsive renderer (`gate_process_events`); the rig information (`three-maze/rig-info@1`), the GPU feature status at the start and when the trace stopped, and the build kind `rig` (`gate_rig_and_gpu_info`) |

Every session, lifecycle, designer, window, look, v1, chosen, valve and mouse run also checks: no visible window of the process tree, no new
console window (a monitor polls all top-level windows; for sessions a probe lists console windows
before and during the run), and nothing left running; every lifecycle case also checks
`port_released`: once the case is over, nothing listens on its port 8795 any more. The scene window of a
session is the program's own (`electron/sceneWindows.cjs`); the harness only paints it offscreen and never
shows it. Every session checks `stimulus_window_fills_its_screen`: the program asked for a full-screen window
on the screen that it chose (`electron/screens.cjs`), a rehearsal on a PC with one screen for one beside the
control window. And `harness_matches_main_js`: the harness repeats the order in which `electron/main.js`
starts, and records whether main.js still has it (`summary.json`, `main_js.rig_mode`: the run mode, and
`startRigRenderer` on the checkout's `dist/` before the backend starts; `main_js.gate_mode`: gate mode starts
after the renderer is served and before the backend). Every flag must be true, so a change to rig mode or to
gate mode fails the bench until `harness/main.cjs` is updated to match.
Every session also checks `zoom_of_the_control_window_stays_there`: a hidden window of the control window's
address is zoomed as with Ctrl and +, before the scene window opens and again after, and the scene window keeps
its own zoom. Chromium keeps one zoom for all windows that show pages of the same address, unless a window is
opened with `zoomMode: 'isolated'`.
Every session also checks `rig_mode_built_renderer` (plan item REN-26): the build was served in rig
mode (`summary.json`, `build`: the dist hash and the requests served), every request of the scene
window went to the served build and found its file, none went to a `localhost` URL or to a
dev-server path (the HMR client `/@vite/client`, `/@id/`, `/@fs/`, `node_modules`), and the
page's only WebSocket was the backend's. At the end,
`no_process_left_by_this_run` checks every process the run started or saw in its trees, by PID and
creation time.

The scene window shows the animal the stimulus and nothing else. In S1, `close`, `crash` and `gate` two checks prove
it, in `blank` the first of them:

- `nothing_but_the_stimulus_in_the_page`: at each screenshot, no element but the canvas can be seen, there is no
  text, and at 9 x 9 places of the window the canvas lies on top and the mouse pointer is hidden. From the page's
  first frame to the last screenshot nothing in the document changed: `harness/watchPage.cjs` watches it with a
  `MutationObserver` from before the page's own scripts run, and has to have seen them build the page. In `blank`
  too, because the page paints the canvas black and changes no element.
- `upper_right_corner_shows_the_maze`: nothing in the screenshots is brighter than the walls of the hallway, about
  115 of 255, as writing would be; and in at least one of them a wall stands in full light in the upper right corner,
  which a box over it would darken (`harness/picture.cjs`). (The sky of `blank` is as bright as writing.)

Data rows (S1, `close`, `blank`, `crash`, `gate`): every data row carries the Teensy timestamp of the sample it was
logged with (the simulated Teensy sets it to sample number x period), so each row names its sample:

- `data_rows_session_start`: the window answers none of the samples that the backend reads while it is
  still registering the experiment (about 9). After `experiment_start` it answers the newest one that it
  has, or a later one, and the first data row is that answer. (The row may carry the timestamp of the
  next sample, if the backend has read that by then.)
- `data_rows_one_per_sample`: from there to the last row, every sample has exactly one row: no
  sample without a row, no sample with two. Allowed around each trial end: the reset row (written
  after the reward pulse, with the newest sample) may share the trial-end row's sample, and the one
  or two samples read during the pulse have no row of their own (the backend drops the renderer's
  stale updates until the reset reaches it).
- `data_rows_reset_frame_loss` and `data_rows_overwritten_between_frames`: none of these samples
  was lost in the renderer by one of its two v0.3 losses (Known limits). A sample lost this way has
  no `position_update`, so it can have no row; these two checks judge such samples, and the check
  above judges every other sample.
- `data_rows_match_position_updates`: every row except the reset rows has the x, y and theta of a
  `position_update` the renderer sent (matched in order), because the backend writes rows only for
  updates and for the reset. One exception, after a crash and after a quit by closing the scene window
  (`close`): the rows after the last row that matched, each with a sample newer than the last update
  in `ws.jsonl`, are not judged. `ws.jsonl` is recorded in Electron. With a crash its last few hundred
  milliseconds are lost, while the backend still logs those updates (2 to 9 rows in each of the 4
  `crash` outputs on disk); a window that closes goes on answering samples for 40 to 260 ms, and the
  recording can miss the last answers (0 to 3 rows in 11 `close` runs).

Each row is also matched to the `position_update` it logged, so every sample without a row is put
in one class, by what happened to its update. For a sample the renderer sent no update for, the
bench reads the signature in `ws.jsonl`, where every frame is in the page's own order with its time
(`t_ms`). Such a sample qualifies only if the page received its `serial_data` once and in order,
and the first update the page sent after that `serial_data` is for a newer sample; its window runs
from the last `position_update` before its `serial_data` to that next update. Each check counts
every class in its evidence:

| Class | What happened to the sample's update |
|---|---|
| `logged_with_newer_sample` | it was logged, but with a newer sample's timestamp: the first signature of the v0.3 low-frame-rate defect (Known limits) |
| `skipped_after_late_update` | it was skipped as a duplicate after an older update had been logged two or more samples late: the low-frame-rate defect's second signature. Exactly: the sample has updates and no row has any of them; an older update, sent before them, was logged with a sample newer than this one; and the page sent each of this sample's updates before it had received any sample newer than that row's |
| `reset_frame_loss` | the renderer sent none, and it is the sample the frame that applied a reset (`position_confirm` with action `set`) took: the first `serial_data` after the reset, or, if that one was overwritten in a burst (`overwritten_between_frames`), the burst's last sample. It arrived at most 20 ms after the reset, with no update in between. At most one sample per reset. The signature of the v0.3 reset-frame loss (Known limits) |
| `overwritten_between_frames` | the renderer sent none, and the next `serial_data`, a newer sample, arrived at most 5 ms after it (in the same burst) and before the next update: the signature of the v0.3 overwrite between frames (Known limits) |
| `no_position_update` | the renderer sent none, without either signature (for example a second sample after a reset that was not overwritten in a burst, or a sample whose next `serial_data` came 6 ms or more later) |
| `update_without_row` | it reached the backend, but no row has it, and it is not `skipped_after_late_update`: a lost row |
| `logged_with_older_sample` | it was logged with an older sample's timestamp |

The facts line shows the counts, for example `from sample 9 on 1 of 331 samples without a row
(1 reset_frame_loss)`, and the number of rows without a `position_update` in `ws.jsonl` when there are any.

### Known failures

A check that fails on a known product defect, in a run where that defect is expected, and only with
that defect's signature, is a known failure. The console prints it on its own
`KNOWN FAILURE <check>: <reason>` line, followed by its evidence; the scenario line says
`N known failure(s)`; `results.json` lists it (`known_failures`, and `known_failure` on the check);
and the final line says `PASSED ..., with N KNOWN FAILURE(S) (<scenario>: <check>, ...)`. A known
failure does not fail the scenario or the exit code; every other failing check does. If the check
also finds anything outside the defect's signature, it is an ordinary failure.

There are three today, the three v0.3 data-logging defects under Known limits: one in the backend
(`hallway_base.py`) and two in the renderer (`PythonCustomScene.vue`). Each has its own
check, so a change in any of them shows on its own. Phase 1 (protocol v1, per-sample motion core)
removes all three code paths; all three checks must then pass.

| Check | Known failure when | The reason line gives |
|---|---|---|
| `data_rows_one_per_sample` | with software rendering only (`--software-gl`, or a WebGL renderer that reports SwiftShader), if every sample without a row is `logged_with_newer_sample` or `skipped_after_late_update` (or a renderer loss, judged by the two checks below), none has two rows, and every reset row follows a trial-end row | the count, split by signature when both occur: `26 of 921 samples from sample 10 on have no row, each with the defect's signature: 25 logged_with_newer_sample (...) and 1 skipped_after_late_update (...: 872: update 871 logged as sample 873) (not counting 157 samples lost in the renderer, judged by their own checks): ...` |
| `data_rows_reset_frame_loss` | in every rendering mode, if a sample is `reset_frame_loss` | the count, every sample number and each one's window: `1 sample (257) without a position_update or a row, with this loss's signature (257: 16 ms after a reset, between updates 256 and 258): ...` |
| `data_rows_overwritten_between_frames` | in every rendering mode, if a sample is `overwritten_between_frames` | the count, every sample number and each one's window (the first 12): `2 samples (607-608) without a position_update or a row, each with this loss's signature (607: replaced by 608 0 ms later, before update 609; 608: replaced by 609 0 ms later, before update 609): ...` |

The two renderer checks find only samples with their own signature, so they are a known failure
whenever they find one; like every data-row check, they fail as an ordinary failure if the data
file cannot be read (no rows, or a timestamp that names no sample).
`data_rows_session_start` and `data_rows_match_position_updates` have no known failure. With a GPU, a `logged_with_newer_sample`
or `skipped_after_late_update` sample makes `data_rows_one_per_sample` an ordinary failure (its
evidence then notes the defect). In every rendering mode, a sample of any other class
(`no_position_update`, `update_without_row`, `logged_with_older_sample`), a sample with two rows,
or a row without a `position_update` makes its check an ordinary failure. So does a renderer or
backend that loses samples in a way of its own: a renderer changed to drop every 40th
`position_update` failed `data_rows_one_per_sample` (`no_position_update`) with a GPU and with
software rendering, and a backend changed to drop or to duplicate every 40th row failed in both
modes too (Known limits has the cases software rendering can hide).

## Requirements

- Windows 10 or 11, in a desktop session. A GitHub Actions `windows-latest` runner (Windows
  Server, no GPU) should work but has not been tried yet; CI runs the bench only when started by
  hand (`.github/workflows/ci.yml`, job `e2e`, with `--software-gl --ci` and the scenarios
  `sim,s2,lifecycle,lifecycle_v1,designer` by default; see Known limits for S1).
- `npm ci` (Electron 44 and vite from `package.json`). Since Electron 42, `npm ci` does not download
  the Electron binary: the runner downloads it into `node_modules/electron/dist` the first time it
  starts (network needed), or run `npx --no install-electron` beforehand.
- The repository venv `.venv` with `python.exe` and `pythonw.exe` (`.venv/Scripts`) and the backend
  packages of `requirements.txt` (websockets, pyserial, nidaqmx, numpy). `npm ci` creates it
  through `setup/setup-python.js`; the NI-DAQmx driver is not needed.
- No Teensy, no NI-DAQ device, no `D:` drive. If `D:` exists (as on GitHub runners) it is not
  written: the rig redirects only `D:\three-maze-data`. The output folder must not be on `D:`.
- Ports 8765 (the session backend) and 8795 (the lifecycle backend) free: close three-maze first.
  The runner checks them before it starts anything and exits with code 2 if one is taken, because
  on Windows a second backend on a taken port crashes on bind instead of moving to the next port.
  Another bench run does not count: the runner waits for it (see Bench lock).
- A GPU is optional: without one, the bench renders with SwiftShader (the harness passes
  `--enable-unsafe-swiftshader`); `--software-gl` forces it. The real app does not pass that
  switch, so on Windows without a usable GPU Electron 44 falls back to WARP (Microsoft Basic Render
  Driver) instead, which the bench does not exercise.

## How long

Measured on the development machine (Windows 11, RTX 5070): the renderer build 2 s, `sim` 6 s,
`s1` 21 s, `s2` 11 s, `lifecycle` 19 s, `lifecycle_v1` 21 s (2026-10-26), `designer` 25 s
(2026-12-25, 10 s of it waiting for two drafts, which the designer writes 5 s after a change), `window` 30 s
(2026-12-25, 8 s of it waiting for a page that does not answer), `look` 20 s (2026-12-30), `v1` 115 s (2026-12-30, 70 s of it
waiting for the frame clocks of its twelve sessions and two rehearsals), `chosen` 30 s, `valve` 40 s and `mouse` 60 s (2026-12-30): about 395 s for the default run.
`--only all` adds `rehearsal` 15 s, `close` 18 s, `blank` 21 s, `crash` 19 s, `gate` 24 s and `t35` 49 s: about 485 s in all.

S1 runs its scene for at least 20 s and on (up to 90 s) until two rewards have been given. With
software rendering (`--software-gl`) trials take longer, and how much depends on the frame rate
SwiftShader reaches. On the development machine the first 11 software runs (2026-10-08) ran at
25-26 frames/s: with the current S1 the scene ran about 34 s and S1 took about 36 s (the scene
ran 48-64 s when a reward was lost, see Known limits). Six of the 7 runs after them ran at 16
frames/s (cause not found): the renderer then overwrites 14-20 % of the samples before a frame
takes them, so the player moves more slowly, the scene ran 46-51 s, and S1 took about 52 s (55 s
with the build).
Expect a CI runner without a GPU to be slower still.

## Options

| Option | Meaning |
|---|---|
| `--only a,b` | scenarios to run (`default`, `all`, or names from `--list`) |
| `--duration S` | minimum S1 scene time in seconds, also for the `gate` scenario (default 20, at most 600; in gate mode the harness allows 300 s plus 1 s per second of scene for the trace to be written at the quit) |
| `--out DIR` | output folder (default: a new `three-maze-e2e-*` folder in the system temp folder). Not on `D:` (refused before anything is created). It must be new, empty, or the output folder of an earlier run (marked by a `.three-maze-e2e` file); anything else is refused with exit code 2. When an earlier run's folder is reused, each scenario's folder `<DIR>/<scenario>` is deleted before that scenario runs, so the simulated rig's appended logs never mix two runs; folders of scenarios not run this time are left as they were, and `results.json` covers only this run |
| `--renderer DIR` | reuse a vite build instead of building one |
| `--software-gl` | render with SwiftShader (`app.disableHardwareAcceleration()`) |
| `--ci` | for shared CI runners: the `sim` self-test measures its tight timing tolerances (first line 45-80 ms after init, median gap 48-52 ms, 24-27 lines in 1.32 s, test pulse 69-90 ms) and reports them in its facts line and `summary.json` instead of asserting them. Its functional checks still run |
| `--keep` | keep the renderer build and the Electron profiles in the output folder |
| `--lock-wait S` | wait at most S seconds for the bench lock while another run holds it (default 3600), then exit with code 2 |
| `--no-wait` | exit with code 2 at once if another run holds the bench lock |

Exit code: 0 all checks passed (known failures do not count, see above), 1 a check failed, 2 the
bench could not run (missing venv, Electron or packages, not Windows, bad arguments, the bench lock
not acquired, an unusable `--out` folder, port 8765 or 8795 in use). Ctrl+C stops the processes
the run started.

## Bench lock and machine load

Every checkout and worktree on a PC shares the bench's fixed ports and its CPU and GPU. So every run
first takes the bench lock (`lib/benchLock.mjs`), before it checks the venv or creates its output
folder. If another bench run or timing measurement holds it, the run says who (process, command,
folder, since when) and waits, every minute saying it still waits, for up to `--lock-wait` seconds;
with `--no-wait` it refuses at once. Waiting runs get the lock in the order they started waiting.

- The lock is the folder `three-maze-bench-lock` in the system temp folder (`%TEMP%`), shared by
  every checkout of the same Windows user. `THREEMAZE_BENCH_LOCK_DIR` moves it (for the lock's own
  tests).
- It is released when the run ends, however it ends. A holder whose process is gone, or whose
  heartbeat (renewed every 10 s) is older than 2 minutes, is removed by the next run, so a crashed
  or killed run never blocks the bench.
- Two modes: `exclusive`, taken by every run of `run.mjs` (the v0.3 scenarios use the fixed ports,
  and the sim self-test asserts timing tolerances) and by every timing measurement; and `shared`,
  for functional v1 scenarios, which will take their ports from the environment (`freePort()` in
  `lib/ports.mjs`) so that several can run at once. Shared holders never run alongside an
  exclusive one, and a waiting exclusive run blocks new shared holders. No scenario uses the
  shared mode yet (v1 scenarios arrive with DPR-18a). Outside this bench, the render tests
  (`test/render`) and the v1 sessions (`test/scenes/smoke.mjs`) take the lock shared, the stall suite
  (`test/perf/stall/run.mjs`) exclusive.

`results.json` records the lock (`bench_lock`: its id, mode, how long the run waited and held it,
and any stale holder it removed) and the machine load (`machine_load`, from
`tools/timing/machine-load.mjs`, which also runs on its own: `node tools/timing/machine-load.mjs`):

- `start`, taken right after the lock and before the run starts anything: the CPU load over 1 s,
  each GPU's engine utilisation (Windows performance counters, and `nvidia-smi` where installed),
  the 10 busiest processes over 1 s, and every other process whose command line names a
  three-maze checkout (other worktrees' builds, tests, backends and shells);
- `during_run_cpu`: the CPU load every 2 s during the run (mean, 95th percentile, maximum); it
  includes this run's own processes;
- `end`, after the run's processes have stopped.

The console shows the lock id and a one-line summary of the start snapshot. The two snapshots
add about 3 s each to a run.

## Reading the output

The console shows one block per scenario:

```
  ---- s1: simulated Teensy: hallway04 runs, ...
  PASS s1          21.5 s  22/23 checks, 1 known failure
             scene 20 s; 60 frames/s; WebGL ANGLE (...); serial 339 sent/339 read; registered at 4.2 s; trials 2, rewards 2, pulses 2 (54.1/65.4 ms); data 330 rows (0 samples short; from sample 9 on 1 of 331 samples without a row (1 reset_frame_loss)); sidecar 3 lines; quit 131 ms; backend exit -0.058 s after Electron
       FAILED <check>: <the evidence, as JSON>
       KNOWN FAILURE data_rows_reset_frame_loss: 1 sample (257) without a position_update or a row, with this loss's signature (257: 16 ms after a reset, between updates 256 and 258): <the known defect>
         evidence: <the evidence, as JSON>
  ...
PASSED: 4/4 scenarios in 61.8 s, with 1 KNOWN FAILURE (s1: data_rows_reset_frame_loss); details in <out>\results.json
```

The facts line is for orientation; a `FAILED` line names the check and shows the numbers it used.
Everything is also in `results.json` in the output folder, whose path is printed first. Per
scenario (`<out>/<scenario>/`):

| File | Content |
|---|---|
| `summary.json` | the harness's record: backend spawn options, markers in the backend output (ms since Electron started), quit events, renderer console counts, screenshots, what could be seen of the page at each |
| `analysis.json` | the numbers the checks use (serial, DAQ pulses, WebSocket counts, data file, sidecar, processes) |
| `backend.log` | backend stdout/stderr, each line with the harness time (`+NNNNNms`) |
| `renderer.log`, `main.log`, `network.log`, `ipc.log` | renderer console, Electron main process (including `electron/main.js`'s own messages), requests, IPC calls |
| `ws.jsonl` | every WebSocket frame the page sent or received (captured through the DevTools protocol) |
| `shot-05s.png`, `shot-mid.png`, `shot-final.png` | screenshots of the offscreen page |
| `sim/serial.jsonl`, `sim/daq.jsonl`, `sim/sim.jsonl` | the simulated rig's logs: every serial line and write, every DAQ write and close (written by the backend process itself, so they survive a crash) |
| `sim/three-maze-data/` | the experiment's data file and its `.renderer.jsonl` sidecar (redirected from `D:\three-maze-data`) |
| `monitor.json`, `monitor.log` | every process of Electron's tree with exact exit codes and times, visible windows, new console windows |
| `probe_console.*.log` | console windows before and during the run |
| `main-js.extracted.js` | the exact `electron/main.js` code the harness ran |

The designer, window, look, v1, chosen, valve and mouse scenarios write `program.json` (checks, the dialogs and what was answered, warnings and
errors of the pages), `main.log` and `monitor.json`, those of designer and look also `shot-*.png`; all but designer have a folder for
each start, such as `first/` and `second/`. The maze that was saved, the user-data folder and the copy of the
program are removed (kept with `--keep`), and with that copy the session folders of `v1`, in `app/data/`.

Lifecycle cases are in `<out>/lifecycle/<case>/` and `<out>/lifecycle_v1/<case>/`: `lifecycle.log`
(Electron side), `marker.txt` (backend side), `monitor.json`, `runner.json`; the v1 runtime's session
folder is `data/lifecycle/` (docs/data-format-v1.md).

## How it works

- `sim/` (`threemaze_sim`): a `sitecustomize.py` that, in a Python process started with
  `THREEMAZE_SIM=1` and `test/e2e/sim` on `PYTHONPATH`, replaces `serial.Serial` with a simulated
  Teensy (the hallway firmware's 13-field CSV at the period of the init line, 16 forward counts per
  sample), `nidaqmx.Task` with a logged analog output, and redirects `D:\three-maze-data` to
  `$THREEMAZE_SIM_DIR/three-maze-data`. The modules are patched right after their first import, so the
  backend's import order is unchanged. If the rig cannot be set up the process exits with code 86,
  so a run can never fall through to real hardware. See `sim/threemaze_sim/__init__.py`.
  `THREEMAZE_SIM_DEVICE` (a JSON file with the fields of a rig file's simulated device,
  `docs/rig-file-v1.md`) gives the legacy stream a trajectory and lick values; with
  `THREEMAZE_SIM_PROTOCOL=v1` the port speaks device protocol v1 instead: the device is the rig
  runtime's reference simulated device (`threemaze/devices/sim`), with scripted or replayed motion
  and fault injection (`sim/threemaze_sim/devicecfg.py`, `device_v1.py`). Neither variable is set by
  the default scenarios. `sim/threemaze_sim/conformance.py` checks a captured v1 exchange against
  the protocol's rules (`python conformance.py <capture>`), for the simulated device or any other.
  The rig runtime's tests run whole sessions of v1 on the same ports, one of them with the Teensy on
  COM3 as a v0.3 rig has it (`test/backend/runtime/test_v03_rig.py`).
- `harness/main.cjs`: the Electron main process of a session. It runs the program's own modules of
  `electron/`, evaluates the rig-mode, backend and quit code of `electron/main.js` by source text
  (`harness/mainjs.cjs`; it stops with an error naming the block if `main.js` is restructured), serves the
  renderer build in rig mode through
  `main.js`'s `startRigRenderer` (plan item REN-26: read into memory, hashed and served on
  `127.0.0.1` from Electron's main process, as `npm run rig` serves `dist/`; README.md, Rig mode),
  in the `gate` scenario starts gate mode through `main.js`'s `startGateMode` (plan item REN-14),
  spawns the backend through it (so the backend gets the app's own spawn options and the rig's
  environment, the build kind and dist hash included), and opens the scene window through
  `electron/sceneWindows.cjs`, but hidden and offscreen, with `harness/watchPage.cjs` as a second preload script, which
  notes what changes in the page, and with a fixture scene (`public/mazes/Hallway04`
  as the control window keeps an imported maze) in its own user-data folder. The owner's profile is never
  read or written.
- `harness/monitor.py` (run with `pythonw.exe`): tracks Electron's process tree by handle, polls the
  visible windows, and terminates what is left of that tree only. `harness/probe_console.py` lists
  visible console windows.
- `lifecycle/`: the lifecycle harness and its two backends: `child_backend.py` (the step-0 backend
  with a fake experiment) and `child_runtime.py` (the v1 rig runtime's process on the simulated
  rig, plan item DPR-06c).
- `designer/`: the scene designer in the real program. `start.mjs` puts a copy of `electron/`, the experiments,
  the mazes and `package.json` beside a link to the renderer build and starts it as `npm run rig` does; it also
  runs on its own. `hook.cjs`, loaded by Electron before the program, replaces what would reach out of the test:
  windows paint offscreen and are never shown, dialogs are answered by the scenario (one that nobody
  expects fails it), the backend is a stand-in, the user-data folder is the run's own. `scenario.mjs` has
  the steps, with real mouse and keyboard events.
- `window/scenario.mjs`: the steps of the window scenario, which the same `start.mjs` and `hook.cjs` run, but
  with the program's real windows, on a desktop that `lib/own_desktop.py` makes for it (`CreateDesktop`).
- `v1/scenario.mjs`: the steps of the scenario `v1`, run in the same way. Its copy of the program has links to
  `threemaze/`, `src/` and the venv, so that the program starts the rig runtime of this checkout; the data go into the
  copy. After a kill the desktop stays until the runtime has ended its session by itself, for at most 30 s; one that has
  not gone by then fails `nothing_is_left_behind`.
- `chosen/scenario.mjs`: the steps of the scenario `chosen`, run in the same way, with a link to `backend/` as well.
- `valve/scenario.mjs`: the steps of the scenario `valve`, run as `chosen` is.
- `mouse/scenario.mjs`: the steps of the scenario `mouse`, run as `chosen` is, and `mouse/watchPage.cjs`, which looks on
  in its stimulus window.
  `hook.cjs` starts the program's own backend there, on a port from 8774 down that is free, so that it runs beside a
  three-maze that somebody is using, and only if pySerial is the simulated one. Everything of the rig is that of `sim/`,
  with `D:\three-maze-data` missing.
- `lib/`: process helpers, the checks and the renderer build: `vite build`, as `npm run rig` runs it,
  but into the output folder, so `dist/` is not touched. `lib/static-server.mjs`, a static server, is
  for `test/render` and `test/scenes`.
- Python bytecode of every child goes to `<out>/pycache` (`PYTHONPYCACHEPREFIX`), not into the
  repository.

The runner stops only processes it started, by PID (and their descendants, `taskkill /T`), never by
image name, so other Node or Python programs are never touched. Three-maze itself must be closed
first, because the bench's backend needs its port 8765 (see Requirements); another bench run is
waited for (see Bench lock and machine load).

## Known limits

- Offscreen frames are painted at a fixed 60 Hz (`setFrameRate(60)`), not at the display's
  refresh. Frame pacing, display sleep and the photodiode question are not exercised. With software rendering the frame rate is lower and the renderer's
  frame-clock warning appears (expected; not a failure).
- Three known v0.3 data-logging defects, reported as known failures until phase 1 removes their code
  paths (see Known failures). The frequencies below are from every unmodified bench output on the
  development machine (Windows 11, RTX 5070) as of 2026-10-08: 39 GPU sessions (28 `s1`, 7
  `close`, 4 `crash`) and 18 software-rendering S1 runs, 12 at 25-26 frames/s and 6 at 16
  frames/s (see How long).
- One of them is in `process_position_update` of `backend/src/hallway_base.py`. It comes from a rule: a
  `position_update` is logged with the timestamp of the newest sample the backend has read, and an
  update that arrives while that sample is already logged is skipped as a duplicate
  (`_last_logged_timestamp`).
  - Low-frame-rate defect (`data_rows_one_per_sample`), shown with software rendering, and expected
    on the rig whenever the renderer's main thread stalls for longer than about one sample period
    (50 ms). The renderer sends a `position_update` only after a frame, so at 25 frames/s it often
    reaches the backend after the next serial sample has been read; it is then logged with that
    newer sample's timestamp, and the following update is skipped as a duplicate
    (`logged_with_newer_sample`). About a quarter of the samples get no row: 25-28 % in each of
    the 12 runs at 25-26 frames/s. At 16 frames/s it was 3-4 % in 5 runs and 8 % in 1, because
    most of the samples were then overwritten in the renderer first (below).
  - When frames take longer than a sample period (16 frames/s), an update can be logged two
    samples late: update 871 logged with sample 873's timestamp, then update 872 skipped as a
    duplicate, so sample 872 has no row although its update reached the backend. This is the
    defect's second signature (`skipped_after_late_update`, exact conditions in the class table),
    a known failure in the same check. Seen in 4 of the 6 runs at 16 frames/s (1 to 3 samples
    each); not at 25-26 frames/s or with a GPU.
  - When the skipped update is the one that crosses the trial end, the player is reset without a
    reward, a trial count or a trial-end row: `trials_and_rewards_match` and
    `data_rows_one_per_sample` then fail as ordinary failures (3 of the 11 runs at 25-26 frames/s
    with the current S1, none at 16 frames/s), with a note in `trials_and_rewards_match`'s
    evidence that names this defect. A lost reward stays an ordinary failure. With a GPU at 60
    frames/s the defect has not shown (0 of 39).
- The other two are in the renderer, `src/scenes/serial/PythonCustomScene.vue`. Each loses a
  sample before the renderer sends its `position_update`, so the backend never sees it. Both are
  known failures in every rendering mode, each with its own check. Their signatures use the order
  and the times of the frames in `ws.jsonl` (exact conditions in the class table).
  - Reset-frame loss (`data_rows_reset_frame_loss`). When the reset (`position_confirm`, action
    `set`) reaches the renderer in the same frame as a new `serial_data`, the reset branch clears
    that sample (`pendingSerialData = null`): it gets no update and no row, and its
    velocity is dropped. A reset clears one sample at most, so the bench counts one at most: the
    sample that frame took, which arrived 0-16 ms after the reset in all 20 cases on disk (limit
    20 ms). Seen in 4 of the 39 GPU sessions (about 1 in 10; 1 sample each, the sample right after
    a trial's reset) and in 12 of the 18 software S1 runs (1 or 2 samples each). Before this check
    existed, it made the default GPU bench fail now and then.
  - Overwrite between frames (`data_rows_overwritten_between_frames`). When two `serial_data`
    arrive between two frames, `handleSerialData` replaces the older one before a frame
    takes it: it gets no update and no row, and its rotation step (`deltaTheta`) is never applied
    (S1 runs straight, so the path does not show it). The two arrive in one burst after a long
    frame: in all 996 cases on disk the newer one came 0-1 ms after the lost one (limit 5 ms),
    while samples otherwise arrive about 50 ms apart. Seen in 13 of the 18 software S1 runs: 2 to
    6 samples in 7 of the 12 runs at 25-26 frames/s, and 115 to 186 samples (14-20 %) in each of
    the 6 runs at 16 frames/s. Not yet seen with a GPU (0 of 39), but any main-thread stall longer
    than about one sample period causes it.
  - A sample without an update that has neither signature is `no_position_update`, an ordinary
    failure; none of the outputs above has one. None has an `update_without_row` sample or a row
    without a `position_update` either (apart from the `crash` rows after the end of `ws.jsonl`,
    see `data_rows_match_position_updates`).
- Software-rendering S1 therefore reports one to three known failures. Of the 17 runs made with the
  current S1 (the 18th is an older 20 s run with one trial), 14 passed with known failures only
  and 3 failed on a lost reward (the trial-end skip above). The manual CI job
  leaves `s1` out; add it by hand to see these defects.
- With software rendering, a lost row or a dropped `position_update` can look exactly like the
  low-frame-rate defect: where updates are logged one sample late, one after another, the sample
  whose row is gone is classed `logged_with_newer_sample`, and a sample whose update is gone may
  still have a row, logged by the update before it. A dropped update whose next sample came in the
  same burst looks exactly like the overwrite. Such a loss is caught only where the defect is not
  active at that moment. Deleting single rows from software outputs (each of about 60 positions in
  turn), the bench caught 44 of 61 and 46 of 67 at 25-26 frames/s and 9 of 62 at 16 frames/s;
  deleting one `position_update` and its row, 38 of 70, 52 of 66 and 11 of 62. With a GPU it
  caught all of them (62 of 62 rows, 73 of 73 updates), and every duplicated row in both modes.
  Live, a renderer changed to drop every 40th `position_update` failed the bench with a GPU (8
  samples `no_position_update`) and with software rendering at 16 frames/s, but there only through
  1 of its 23 dropped updates: 15 samples kept a row through the lag and 7 fell in a burst. A
  backend changed to drop or to duplicate every 40th row failed in both modes.
- The renderer losses are judged from the WebSocket frames (`ws.jsonl`), not from the renderer's
  animation frames, which the bench does not see. Every real case on disk is inside the time
  limits (5 ms, 20 ms), but GPU reset-frame losses arrived 15-16 ms after the reset, so a frame
  delayed by more than about 4 ms turns a real one into an ordinary failure (a false red, never a
  hidden fault). A renderer fault that drops an update outside a burst or later than
  20 ms after a reset fails as an ordinary failure; one that drops the update of a sample inside a
  burst, or of the first sample after a reset, looks exactly like the known loss and is reported as
  it. A sample whose `serial_data` reached the page twice, out of order, or never, or with no
  update after it, is `no_position_update`, an ordinary failure.
- No real devices: the Teensy and the NI-DAQ are models of what the repository's code expects (the
  firmware source is not in the repository). USB-serial and DAQ driver timing are not modelled.
  Pulse widths (about 50 to 80 ms for 70 ms) are reported, not checked.
- The step-0 lifecycle cases use a fake experiment; `crash` and `t35` cover the real one. The v1
  cases run a real session on the simulated rig, but without a motion worker: its samples are
  recorded and, as nobody takes them, reported as never sent (a session alarm, in `session.json`
  and `events.jsonl`).
- Windows session end is not covered.
- `designer` paints offscreen: the window buttons Windows draws over the title bar, the focus and the
  shortcuts of the program's hidden menu (reload, zoom) are not exercised. The rules for the shortcuts
  are tested without Electron in `test/frontend/designer/files/designerWindow.test.ts`.
- `window` runs on a desktop that Windows does not show: nothing is composed there and no task bar lies over the
  windows, so it cannot show whether a task bar covers the stimulus, and frames follow Chromium's timer (about
  57 Hz) instead of the display. Its checks need a PC with two screens to say something about two. In `v1`, on such a
  desktop too, the frame clock therefore fails its self-test on every PC, and its sessions run because that is allowed.
- The session backend needs port 8765 and the lifecycle backend 8795, so the bench cannot run
  while three-maze is open: the runner refuses with exit code 2 and "close three-maze first". It
  never stops another program's backend. Another bench run holds the bench lock, so a second run
  waits for it instead; a program that uses the ports without the lock (three-maze itself, or a
  bench from a commit before the lock) is caught only by the port check.
- Windows only (pythonw, Windows process and window APIs).
