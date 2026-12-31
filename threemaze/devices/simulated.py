"""Driver "simulated": the reference simulated device of device protocol v1 (threemaze/devices/sim)
in the runtime's own process, so that a session runs on any PC without hardware (rigs/sim.json),
the rig PC included. With the profile legacy-v0.3 it is the Teensy of a v0.3 rig instead
(rigs/sim-v03.json), which is started by the line that v0.3 sent and read as that Teensy is.

With `periodUs` the device streams samples and can serve the motion role; with `outputs` it
drives output channels and can serve the reward role. Its motion comes from `trajectory`
(segments, a per-sample file or the replay of a recorded stream) and `faults` injects transport
faults; docs/rig-file-v1.md lists the fields.

The device sits behind SimPort, an in-process serial port, and is read like a device on a real
port: it is a SerialLineSource (serial_lines.py) in profile v1, so the reader thread of plan item
DPR-03 frames, checks and parses its lines, and the host's side of device-v1.md section 6 runs as
for any v1 device: stop and hello when the session is armed, with the hello checked against the
rig file (rule H5); a heartbeat to a device that declares one (rule H7); start; stop and its stop
report; stop to a device with outputs whenever outputs are made safe. Every line the device sends,
and every command, is written to <session>/raw/<device>.tsv ("three-maze raw capture 1"), each
line stamped with the session clock at the read that completed it. The device logs every command,
fault and pulse to <session>/sim/<device>.jsonl, and this driver logs there the runtime's calls
(open, start, safe_state, stop, close) and the hello it received.
"""
import hashlib
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from ..api import DeviceContext, DeviceError, register
from ..config.rig import device_defaults
from ..record.tables import json_line
from .profiles import Profile
from .profiles.legacy_v03 import LegacyV03Profile, LegacyV03Settings
from .profiles.v1 import V1Profile, V1Settings
from .serial_lines import SerialLineSource
from .sim.model import SimConfig, config_from_entry, config_problems, sim_device
from .sim.motion import AXES, MotionError
from .sim.port import SimPort


def _resolve(rig_dir: Path, path: str) -> Path:
    p = Path(path)
    return p if p.is_absolute() else rig_dir / p


class SimLog:
    """The device's own log, sim/<device>.jsonl in the session folder: one JSON object per line."""

    def __init__(self, name: str, ctx: DeviceContext):
        self._name = f"sim/{name}.jsonl"
        self._clock, self._files = ctx.clock, ctx.files

    def write(self, event: str, **fields: Any) -> None:
        if self._files is not None:
            self._files.put(self._name, json_line({"t_ns": self._clock.now_ns(), "event": event,
                                                   **fields}))


@register("simulated")
class SimulatedDevice(SerialLineSource):
    driver_version = "1"

    @classmethod
    def roles(cls, config: Mapping[str, Any]) -> frozenset[str]:
        has_licks = config.get("lick") or config.get("profile") == LegacyV03Profile.name
        return super().roles(config) - (frozenset() if has_licks else {"lick"})

    @classmethod
    def axis_count(cls, config: Mapping[str, Any]) -> int | None:
        return AXES if "periodUs" in config else 0

    @classmethod
    def check_config(cls, config: Mapping[str, Any], rig_dir: Path) -> list[tuple[str, str]]:
        problems = config_problems(config)
        if not cls.roles(config):
            problems.append(("", "a simulated device needs periodUs (to stream samples) or"
                                 " outputs >= 1 (to drive outputs)"))
        trajectory = config.get("trajectory")
        if not problems and trajectory:
            # A trajectory file that cannot be read or used refuses the rig file, before arming
            try:
                config_from_entry(config, lambda path: _resolve(rig_dir, path))
            except MotionError as exc:
                problems.append(("/trajectory/file" if "file" in trajectory else "/trajectory",
                                 str(exc)))
        return problems

    def __init__(self, name: str, config: Mapping[str, Any], ctx: DeviceContext):
        super().__init__(name, config, ctx)
        self.log = SimLog(name, ctx)
        self.files: dict[str, dict[str, str]] = {}

    # --- SerialLineSource ---------------------------------------------------------------------

    @classmethod
    def profile_for(cls, config: Mapping[str, Any],
                    calibration: Mapping[str, Any] | None) -> Profile:
        matrix = (calibration or {}).get("matrix")
        if config.get("profile") == LegacyV03Profile.name:
            defaults = device_defaults("serialLinesDevice")
            return LegacyV03Profile(LegacyV03Settings(
                init_lines=defaults["initLines"], init_delay_ms=0, period_us=config["periodUs"],
                time=defaults["time"], matrix=matrix))
        return V1Profile(V1Settings(
            device_id=config["deviceId"], period_us=config.get("periodUs", 0), matrix=matrix,
            n_axes=cls.axis_count(config), outputs=config.get("outputs", 0)))

    def sim_config(self) -> SimConfig:
        """What the device behind the port is; MotionError if its trajectory cannot be used."""
        return config_from_entry(self.config, self.ctx.resolve)

    def open_port(self) -> SimPort:
        try:
            cfg = self.sim_config()
        except MotionError as exc:
            raise DeviceError(f"device {self.name!r}: {exc}") from None
        self.files = {role: {"path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
                      for role, path in cfg.files.items()}
        self.log.write("open", device=self.name, config=self.config, files=self.files)
        return SimPort(sim_device(cfg, self.log.write), timeout=self.read_timeout_s,
                       name=f"sim-{self.name}", on_drop=self._dropped)

    # --- lifecycle, logged in the device's log ------------------------------------------------

    def open(self) -> None:
        try:
            super().open()
        finally:
            received = getattr(self.profile, "received_hello", None)
            if received is not None:
                self.log.write("hello", hello=received.as_dict())

    def start(self) -> None:
        self.log.write("start")
        super().start()

    def stop(self) -> None:
        if not self.streaming:
            return
        self.log.write("stop")
        super().stop()
        if self.stop_report is None and self.profile.name == V1Profile.name:
            self.log.write("no_stop_report", timeout_s=self.profile.settings.stop_timeout_ms / 1000)

    def safe_state(self) -> None:
        self.log.write("safe_state")
        super().safe_state()

    def close(self) -> None:
        opened = self.port is not None
        super().close()
        if opened:
            self.log.write("close")

    def describe(self) -> dict[str, Any]:
        # SerialLineSource gives the hello, the stop report, the raw-line log, the reader's
        # numbers and the fields of device protocol v1, section 8.3, that rule H9 records for
        # each device, an output device too: profile, guarantees, levels, counters, output_timing
        return {**super().describe(), "device_id": self.config["deviceId"],
                "period_us": self.config.get("periodUs", 0), "axes": self.axis_count(self.config),
                "outputs": self.config.get("outputs", 0), "files": self.files,
                "sim_log": f"sim/{self.name}.jsonl"}

    def _dropped(self, delivery) -> None:
        self.log.write("dropped", reason="input buffer full", seq=delivery.seq, kind=delivery.kind)
