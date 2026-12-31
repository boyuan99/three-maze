# Rig tools

Commands for a visit to the rig, for PowerShell in the repository folder, with three-maze closed. Only the capture needs the Teensy, and only the test of the valve the NI card. Every output goes to `out\`, which git ignores.

```powershell
# Update: git pull, npm ci, the Electron binary, the Python packages; prints and saves the versions
powershell -ExecutionPolicy Bypass -File scripts\rig-update.ps1
powershell -ExecutionPolicy Bypass -File scripts\rig-update.ps1 -Ref phase1-gate-1   # a tag or branch

# Displays, GPUs, versions and the Windows session as one JSON file
npm run rig:info

# Audit the data files of v0.3 (it only reads them); keep the quotes around the pattern
.venv\Scripts\python tools\retro_gain_check.py "D:\three-maze-data\*.txt" --csv out\audit.csv

# Record the Teensy's stream as it arrives, for 30 minutes (Ctrl+C stops early)
.venv\Scripts\python tools\capture_raw.py --port COM3 --minutes 30

# Open the valve on an output of the NI card: once for 70 ms, or 100 times (Ctrl+C closes it at once). No animal may be at the spout
.venv\Scripts\python -m threemaze.runtime.valve_test --output Dev1/ao0 --volts 5 --ms 70
.venv\Scripts\python -m threemaze.runtime.valve_test --output Dev1/ao0 --volts 5 --ms 70 --pulses 100 --every-ms 500
```

- **`scripts\rig-update.ps1`** needs the network for git, npm, the Electron binary and pip, and does nothing if tracked files have local changes. It prints Node, npm, Electron (package and binary), three.js, Rapier, Python and every package of `requirements.txt` beside the version it is pinned to, with the time each step took, and saves the printout in `out\rig-update\`. Exit code 1 if a step failed or a version is not the pinned one. On the development PC, with the downloads already cached, it took 36 to 39 s; a first run on the rig downloads everything and takes longer.
- **`npm run rig:info`** writes `out\rig-info\rig-info-<computer>-<date>-<time>.json`, or the file that `npm.cmd run rig:info -- --out FILE` names, and prints a summary with warnings: displays with different refresh rates, a remote-desktop session, drawing in software, several GPUs. It opens no visible window and changes nothing.
- **`tools\retro_gain_check.py`** takes files or patterns, which it expands itself because cmd and PowerShell do not, and writes one row for each file: effective gain, device period, lost samples, trials, heading checks. A file that it cannot analyse has its error in the row, and the audit goes on (exit code 1). It does not write the table into a folder that holds data files.
- **`tools\capture_raw.py`** sends the device nothing but the line with which the experiments start it (`10000,50,10,1`, 2 s after opening the port; `--no-init` sends nothing at all), and writes every line it receives to `out\capture\`, exactly as it came, with the time from `perf_counter_ns`.
- **`threemaze.runtime.valve_test`** is what **Valve test**, in the list of the control window, starts, where all of this is easier ([Testing the valve](running-v1-experiments.md#testing-the-valve)). It says of each pulse in a line how long it was, and in the last one what came of the test. With `--rig rigs\my-rig.json` in the place of `--output` and `--volts` it opens the valve of a rig file, by the limits of that. It writes no file.
