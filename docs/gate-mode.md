# Gate mode

Gate mode is rig mode with a second record beside the session's data: what the computer was doing while the frames were drawn, so that each late frame can be given a cause. The sessions that decide whether the renderer moves into a worker of its own ([ADR-0003](adr/0003-render-worker-priority.md), Decision 2) run in it, and [gate analysis](timing/gate-analysis.md) says how they are judged. Other sessions record none of this.

```bash
npm.cmd run rig -- --gate                         # the bundle goes to out/gate/gate-<date>-<time>/
npm.cmd run rig -- --gate-dir=D:/gate/session-1   # or THREEMAZE_GATE=1 and THREEMAZE_GATE_DIR
```

It has to be `npm.cmd`: in PowerShell plain `npm` keeps the option for itself, and three-maze runs without a record. When it records, the terminal says `Gate mode: recording into` and the folder.

## The bundle

`electron/gateMode.cjs` writes these files. A folder that already holds a bundle is refused: the app says so and quits, so no session's bundle is overwritten.

| File | Content |
|---|---|
| `trace.json` | a Chromium trace (Electron's `contentTracing`) of the scene window's renderer process and the GPU process, from the scene window's page load to the end of the session: the scene window closing, or the app quitting, which waits until the trace is on disk |
| `process-events.jsonl` | start and end of the gate and of the trace, windows opened and closed, processes that are gone (`child-process-gone`, `render-process-gone`), unresponsive windows, updates of the GPU information; each with the wall time and the main process's monotonic clock |
| `gpu.json` | the GPU feature status and `app.getGPUInfo('basic')` |
| `rig-info.json` | the [`npm run rig:info`](rig-tools.md) probe, run in an Electron of its own before the backend and the windows start; it is ended if it has not exited 5 s after writing the file, so that a second Electron never runs into the session |
| `gate.json` | the options, the trace's size, how full its buffer was, when it stopped, and errors |

The trace has the categories `toplevel` (every task of every thread, with its duration), `devtools.timeline` (animation frames, script, style, layout, paint, garbage collection) and `v8`, and is recorded until full into a buffer of 1 GiB. `THREEMAZE_GATE_TRACE_CATEGORIES`, `THREEMAZE_GATE_TRACE_PROCESSES` (`scene`, `scene-gpu` or `all`) and `THREEMAZE_GATE_TRACE_BUFFER_KB` change this.

## What it costs

Measured on the development PC on 2026-10-26, in an offscreen window at 60 Hz. The cost on the rig, and the size of a 30-minute trace, are still to be measured there.

| Run | Trace | Written in |
|---|---|---|
| frame loop of the stall suite, 60 s | 75.7 MB, 1.4 % of the buffer | 3.4 s |
| end-to-end bench, scenario `gate`, 20 s of scene | 34.8 MB, 0.7 % of the buffer | 2.1 s |
| the same, `npm.cmd run test:e2e -- --only gate --duration 600` | 1.10 GB, 23.4 % of the buffer, 4,787,966 events, among them 257,011 tasks and 35,956 animation frames of the scene's main thread | 27.3 s, at the quit |

- **Frames.** Three untraced and two traced runs of the 60 s frame loop (`test/perf/stall`, `--stalls 0 --modes main --trace both`, 3,601 frames each) all had no late interval, no missed frame and no long task. The mean time of a callback was 0.085 to 0.093 ms. The longest interval between two callbacks was 18.7 to 19.1 ms untraced, 21.2 and 19.2 ms traced.
- **Writing is slow on a busy computer.** Once, while other test suites ran, a 60 s trace was not written within 6 minutes. The 20 s trace with `gpu`, below, once took about 90 s. Close everything else before a session.
- **Long sessions.** At the rate of the 10-minute run, 30 minutes give about 3.3 GB and fill about 70 % of the buffer. A trace of more than about 5 minutes is longer than the longest string V8 holds (2^29 - 24 characters), so it cannot be read with one `JSON.parse`; `forEachTraceEvent` in `test/e2e/lib/checks.mjs` reads it event by event, in 7.0 s for the 10-minute one.
- **What fills it.** A 20 s trace of every process with the category `gpu` had 59.9 MB. The events of `gpu` made a third of it, the tasks of the I/O threads (`Chrome_ChildIOThread`) of the renderer and the GPU process 27 %, the renderer's compositor thread 21 %. `gpu` is left out for that: with it the buffer would be full before the end of a 30-minute session, and work in the GPU process shows without it, as the tasks of its threads.
