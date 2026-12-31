"""Data format v1: every table and log of a session folder, column by column.

This module is the code twin of docs/data-format-v1.md; test/backend/runtime/test_data_format.py
checks that the page lists exactly these columns and fields. Until plan item DPR-26 freezes the
format as 1.0.0 (before v1.0-rc), it is a draft: FORMAT_VERSION carries a draft number, which a
change before the freeze raises, and every session.json records it.

Units are the last part of a column name: _us and _ns (integer microseconds and nanoseconds),
_cm (scene units, 1 unit = 1 cm, ADR-0001), _rad, _counts (raw sensor counts). Device times are
integers.
"""
from dataclasses import dataclass

from .tables import Column, TableSpec

FORMAT = "three-maze-session"
FORMAT_VERSION = "1.0.0-draft.9"

SAMPLES = "samples.tsv"
LICKS = "licks.tsv"
POSES = "pose.tsv"
FRAMES = "frames.tsv"
TRIALS = "trials.tsv"
EVENTS = "events.jsonl"
COMMANDS = "commands.jsonl"
LONG_TASKS = "longtasks.jsonl"

MAX_AXES = 16  # device protocol v1, section 4.1


def _c(name, kind, doc, unit=None, optional=False):
    return Column(name, kind, unit, doc, optional)


def samples_spec(n_axes: int, n_licks: int = 0) -> TableSpec:
    """samples.tsv for a motion device with n_axes sensor axes (1 to 16), of which the session records
    n_licks lick channels."""
    if not 1 <= n_axes <= MAX_AXES:
        raise ValueError(f"a motion device has 1 to {MAX_AXES} sensor axes, not {n_axes}")
    raw = tuple(
        _c(f"raw_{j}_counts", "number",
           f"Counts of sensor axis {j} since the previous sample, before calibration: integers from"
           " a v1 device (the difference of its running totals, device protocol v1, D6 and"
           " section 7.2), with a fraction in a rehearsal, whose sensors are finer.", "counts")
        for j in range(n_axes))
    licks = tuple(
        _c(f"lick_{c}", "int",
           f"Lick channel {c} at this sample: 1 if the device reported contact at the end of the"
           " sample's window, else 0; of a legacy-v0.3 device the value that it sent with the sample,"
           " 0 without contact.")
        for c in range(n_licks))
    return TableSpec(SAMPLES, (
        _c("seq", "int",
           "Sample number, uint32: the device's own (seq_source device) or numbered by the runtime"
           " from 0 (seq_source host, profile legacy-v0.3); session.json says which."),
        _c("t_dev_us", "int",
           "End of the sample's window on the device clock, unwrapped to 64 bits (device protocol"
           " v1, H6); the session clock at receipt in us for a device without a clock"
           " (time_source host).", "us"),
        _c("t_host_ns", "int",
           "Session clock (time.perf_counter_ns) at the read that completed the sample's line"
           " (device protocol v1, H1): when the runtime received it.", "ns"),
        _c("dt_us", "int",
           "Time the displacement covers: t_dev_us minus the previous sample's, so longer than one"
           " period after a gap. An estimate if flags bit 8 is set, as for a stream's first sample; for"
           " a device without a clock it is always one, the period of the rig file.",
           "us"),
        _c("gap", "int",
           "Samples lost just before this one: counted from seq (seq_source device) or inferred"
           " from the device clock (seq_source host); 0 when none."),
        _c("flags", "int",
           "Bits 0-7: the device's flags byte (bit 0 count_incomplete, bit 1 no_tracking); bit 8"
           " (256): dt_estimated; bit 9 (512): dt_mismatch. The flags of the link protocol's"
           " sample (protocol/v1/SPEC.md, section 8)."),
        *raw,
        _c("d_fwd_cm", "float",
           "Forward displacement: row 0 of C * raw, C the rig file's calibration matrix, summed"
           " over the axes in ascending order in double precision (device protocol v1, 7.2).",
           "cm"),
        _c("d_left_cm", "float", "Leftward displacement, left positive: row 1 of C * raw.", "cm"),
        _c("d_yaw_rad", "float",
           "Heading change, counter-clockwise seen from above positive: row 2 of C * raw.", "rad"),
        *licks,
    ), "One row per device sample the runtime accepted, written when it was received, whatever the"
       " renderer does.")


LICKS_SPEC = TableSpec(LICKS, (
    _c("seq", "int",
       "The sample the edge belongs to: the first one whose window ends at or after it; empty if the"
       " stream ended before that sample came.", optional=True),
    _c("t_dev_us", "int",
       "Device time of the edge, on the clock of samples.tsv. With lick_timing edge the device measured"
       " it; with lick_timing sample it is the time of sample seq, at which the edge was seen, up to one"
       " sample period after it.", "us"),
    _c("t_host_ns", "int", "Session clock at the read that completed the edge's line: when the runtime"
                           " received it.", "ns"),
    _c("channel", "int", "The lick channel, from 0."),
    _c("level", "bool", "1: contact began (onset); 0: it ended (offset)."),
), "One row per lick edge, in the order received; only if the rig file binds the role lick.")


POSES_SPEC = TableSpec(POSES, (
    _c("seq", "int",
       "The sample this pose follows: the motion core's pose after it processed sample seq (one"
       " pose per sample, link protocol P1); joins pose.tsv to samples.tsv."),
    _c("epoch", "int",
       "Teleport and reset counter of this pose (ADR-0002); a teleport that the task makes at this"
       " sample begins the next one."),
    _c("t_dev_us", "int", "t_dev_us of sample seq.", "us"),
    _c("x_cm", "float", "Agent position x (scene units, 1 unit = 1 cm).", "cm"),
    _c("feet_y_cm", "float",
       "Height of the agent's feet; the eye is at feet_y_cm plus the rig file's eye height"
       " (ADR-0001 R3).", "cm"),
    _c("z_cm", "float", "Agent position z.", "cm"),
    _c("yaw_rad", "float",
       "Heading as the motion core integrated it: 0 looks down -Z, counter-clockwise seen from"
       " above positive (ADR-0001 R1).", "rad"),
    _c("contact", "bool", "The mover met a wall during this sample."),
    _c("airborne", "bool", "No floor under the agent after this sample (falling)."),
    _c("world", "token", "The world of the pose, whose coordinates these are."),
    _c("t_host_ns", "int", "Session clock when the pose's batch reached the runtime.", "ns"),
), "One row per pose the motion worker sent (pose.batch), in the order received.")

FRAMES_SPEC = TableSpec(FRAMES, (
    _c("frame", "int",
       "Frame index of the render host: 0 for the first requestAnimationFrame callback after"
       " ready, then +1 per callback, so a jump means that frame records were lost."),
    _c("raf_us", "int",
       "The callback's requestAnimationFrame timestamp (the frame record's t_raf_us), on the"
       " render host's clock (time_origin_us).", "us"),
    _c("entry_us", "int", "performance.now() when the callback started (t_start_us).", "us"),
    _c("exit_us", "int", "performance.now() when the callback returned (t_end_us).", "us"),
    _c("epoch", "int", "The epoch of the pose drawn."),
    _c("seq", "int",
       "The sample whose pose was drawn, or the earlier of two when the frame interpolated;"
       " empty before the first pose.", optional=True),
    _c("seq_next", "int",
       "The later of the two samples when the frame interpolated between poses; empty"
       " otherwise.", optional=True),
    _c("t_dev_us", "int",
       "The device time the frame stands at: that of the pose drawn. A fade between two worlds"
       " holds the last pose of the old one, and this time goes on meanwhile, past that of sample"
       " seq; empty before the first pose.", "us", optional=True),
    _c("flags", "int",
       "The frame record's flags as sent: bit 0 blank, bit 1 frozen, bit 2 hidden, bit 3 context"
       " lost, bit 4 programs or textures rose after ready, bit 5 veiled, bit 6 covered, bit 7"
       " looked: in a rehearsal, the heading in the picture was that of a person's mouse, ahead of"
       " the pose (link protocol, section 11). The next seven columns repeat bits 0-6."),
    _c("blank", "bool",
       "flags bit 0: the screen was black, because the task or an operator had blanked it or, at"
       " the first sample, because the task sent the agent elsewhere at once. The colour of a"
       " transition between two worlds is not meant."),
    _c("frozen", "bool",
       "flags bit 1: the animal's running did not move the agent, because the task, an operator or"
       " a transition between two worlds held it."),
    _c("hidden", "bool", "flags bit 2: the document was hidden."),
    _c("context_lost", "bool", "flags bit 3: the WebGL context was lost."),
    _c("post_ready_rise", "bool",
       "flags bit 4: shader programs or textures rose after ready (ADR-0003 1b)."),
    _c("veiled", "bool",
       "flags bit 5: the colour of a transition between two worlds was mixed into the picture, or"
       " hid it."),
    _c("covered", "bool", "flags bit 6: it hid the picture: nothing but the colour was seen."),
    _c("world", "token",
       "The world of the pose drawn. Nothing of it was seen if blank or covered is 1, nor before"
       " the first pose, while seq is empty and the screen black."),
    _c("time_origin_us", "int",
       "performance.timeOrigin of the render host's realm in whole us: names the clock of"
       " raf_us, entry_us and exit_us; not itself a time stamp (link protocol, R1).", "us"),
    _c("t_host_ns", "int", "Session clock when the frame's batch reached the runtime.", "ns"),
), "One row per rendered frame (render.report frames), in the order received. The columns"
   " frame, raf_us, entry_us, exit_us, hidden, context_lost and post_ready_rise are the input of"
   " the gate analysis (docs/timing/gate-analysis.md, section 2).")

# The columns of bit 0, bit 1 and so on
FRAME_FLAG_COLUMNS = ("blank", "frozen", "hidden", "context_lost", "post_ready_rise", "veiled",
                      "covered")

TRIALS_SPEC = TableSpec(TRIALS, (
    _c("trial", "int", "Trial index, as the task numbers its trials."),
    _c("block", "token", "The trial's block in the experiment file; empty for a trial that is not"
       " planned.", optional=True),
    _c("world", "token",
       "The world the trial took place in: the one the agent was in when it started, or the one it"
       " was sent to at the sample that started it."),
    _c("start_seq", "int", "Sample at which the trial started (the trial_start event's seq)."),
    _c("start_epoch", "int", "Epoch at the start."),
    _c("start_t_dev_us", "int", "Device time of the start sample.", "us"),
    _c("start_t_host_ns", "int", "Session clock when the trial_start event reached the runtime.",
       "ns"),
    _c("end_seq", "int", "Sample at which the trial ended; empty if it had not ended when the"
       " session ended.", optional=True),
    _c("end_epoch", "int", "Epoch at the end (before any teleport that the end causes).",
       optional=True),
    _c("end_t_dev_us", "int", "Device time of the end sample.", "us", optional=True),
    _c("end_t_host_ns", "int", "Session clock when the trial_end event reached the runtime.", "ns",
       optional=True),
    _c("outcome", "token",
       "The outcome that the task gave when it ended the trial, a name from the experiment file, or"
       " an operator, any name; empty if the next trial was started without ending this one or the"
       " session ended first.", optional=True),
    _c("ended", "bool", "1 if the task or an operator ended the trial or started the next one; 0 if"
       " the session ended first."),
    _c("operator", "bool", "1 if an operator had a part in the trial: they started or ended it, did"
       " something while it was open, such as give water, or held the agent or the screen black as"
       " it began."),
    _c("void", "token",
       "Why the trial does not count, whatever its outcome is: worker_silent, nothing was heard of the"
       " motion worker for too long; samples_silent, no sample came from the ball; picture_lost, the"
       " session has lost its picture in it. Empty for a trial that counts.", optional=True),
    _c("rewards_requested", "int", "Rewards that the task asked for in this trial."),
    _c("reward_requested_us", "int",
       "How long the valve was to be open for them, summed (one in microlitres adds nothing if the"
       " calibration does not tell its width).", "us"),
    _c("rewards_done", "int", "Those whose outcome is done: given as they were asked for."),
    _c("rewards_truncated", "int",
       "Those for which the valve closed too early: the session ended, or its device did not hold"
       " it open."),
    _c("rewards_refused", "int",
       "Those refused, by the limits of the rig file or by the device: no water came."),
    _c("rewards_failed", "int",
       "Those that failed in the device: nobody knows how much water came."),
    _c("rewards_unresolved", "int",
       "Those of which the device has said nothing: outcome unresolved, or no outcome at all when"
       " the session ended."),
    _c("reward_delivered_us", "int",
       "How long the valve was open for those that are done or truncated, summed as it was measured"
       " (one that nobody has measured adds nothing).", "us"),
    _c("values", "json",
       "What the experiment records of every trial (record.perTrial of its file), each value by its"
       " name, as in the trial_end event; {} if it records nothing, or the session ended first."),
), "One row per trial, written once the trial has ended, the next trial has started (or the"
   " session ended) and every reward of the trial has an outcome, so that it states commanded"
   " against acknowledged reward.")


@dataclass(frozen=True)
class Field:
    """A top-level field of a log's JSON objects."""

    name: str
    required: bool
    doc: str


@dataclass(frozen=True)
class LogSpec:
    file: str
    fields: tuple[Field, ...]
    doc: str

    @property
    def names(self) -> tuple[str, ...]:
        return tuple(field.name for field in self.fields)


EVENT_SOURCES = ("motion", "task", "render", "runtime", "device", "operator")
# The link protocol's events (SPEC.md, section 10) that are the task's; the others are the motion
# core's
TASK_EVENTS = ("task_state", "task_event", "timer", "variables", "display", "freeze", "reward",
               "world_switch", "trial_start", "trial_end", "trial_ignored", "task_fault",
               "task_end")
# ... and those that the runtime makes itself, which nobody else may send: what became of water, which is
# in commands.jsonl, and a trial that does not count
RUNTIME_EVENTS = ("output", "trial_void")
# Why a trial does not count
VOID_REASONS = (WORKER_SILENT, SAMPLES_SILENT, PICTURE_LOST) = (
    "worker_silent", "samples_silent", "picture_lost")

EVENTS_SPEC = LogSpec(EVENTS, (
    Field("t_host_ns", True, "Session clock when the event reached the runtime, or happened in"
                             " it."),
    Field("src", True, "Who reported it: " + ", ".join(EVENT_SOURCES) + "."),
    Field("kind", True, "What happened: for example zone, fall, land, teleport_applied, seq_gap"
                        " or guard (motion), trial_start or trial_end (task), ready or clock"
                        " (render), state, alarm or warning (runtime), warning (device), command"
                        " (operator: what one asked for, and what became of it)."),
    Field("seq", False, "Stamp: the sample the event belongs to (ADR-0002, Stamps)."),
    Field("epoch", False, "Stamp: the epoch in force at the event: of a world_switch the one it"
                          " ends, of a teleport_applied the one it begins, of a stale crossing its"
                          " own."),
    Field("t_dev_us", False, "Stamp: t_dev_us of sample seq."),
    Field("world", False, "Stamp: the world the event happened in."),
    Field("stale", False, "true: the event carries an epoch older than the runtime's, so it was"
                          " logged and not acted on."),
    Field("data", False, "Every other field of the event, as reported."),
), "Every non-stream event, one JSON object per line, in the order the runtime received them (for"
   " the motion worker's events: dispatch order, link protocol V2).")

COMMAND_KINDS = ("command", "ack", "request", "outcome")
OUTCOMES = ("done", "truncated", "refused", "failed", "unresolved")
TIMING_CLASSES = ("hardware", "software", "unreported")

COMMANDS_SPEC = LogSpec(COMMANDS, (
    Field("t_host_ns", True, "Session clock when the record reached the runtime, or was sent by"
                             " it."),
    Field("src", True, "Who sent it: motion (the motion worker), runtime, device or operator."),
    Field("kind", True, "command: a command of a code task to the motion worker; ack: the motion"
                        " worker's acknowledgement of one; request: an output request, such as a"
                        " reward; outcome: the one terminal outcome of a request."),
    Field("cmd_id", True, "The command's id: unique within a session, shared by a command and"
                          " its ack, and by a request and its outcome."),
    Field("action", False, "What is asked for: reward, or prime, a flush of the valve's line; what"
                           " is commanded: teleport, freeze, display or setGain."),
    Field("trial", False, "Request: the trial a reward of the task belongs to, when the requester"
                          " names it."),
    Field("seq", False, "Stamp of the sample that triggered the request or command."),
    Field("epoch", False, "Stamp: the epoch, or for a command, the epoch it brings in."),
    Field("t_dev_us", False, "Stamp: t_dev_us of sample seq."),
    Field("apply_seq", False, "Command: the sample after which it is to be applied (ADR-0002,"
                              " Code tasks)."),
    Field("applied_seq", False, "Ack: the sample after which it was applied."),
    Field("width_us", False, "Request: how long the valve was to be open; without it"
                             " data.volume_ul, a volume that nobody has measured, or"
                             " data.duration_ms, the value of the task that says how long. Outcome:"
                             " how long it was open, as its device or the runtime has measured it;"
                             " absent if nobody has, or if it was not opened."),
    Field("outcome", False, "Outcome: " + ", ".join(OUTCOMES) + "."),
    Field("timing", False, "Outcome: the timing class of the width, "
                           + ", ".join(TIMING_CLASSES) + " (device protocol v1, section 8.4)."),
    Field("device", False, "The output device, by its name in the rig file."),
    Field("data", False, "Any other field, of an outcome above all reason and volume_ul."),
), "Every output request and its outcome, every command of a code task and its acknowledgement, one"
   " JSON object per line, in the order the runtime received or sent them: with an operator's"
   " requests (events.jsonl) what a replay needs besides the samples.")

LONG_TASKS_SPEC = LogSpec(LONG_TASKS, (
    Field("type", True, "longtask or long-animation-frame (PerformanceEntry.entryType), or handler"
                        " (one of the app's own timed handlers)."),
    Field("name", False, "PerformanceEntry.name, or the handler's name."),
    Field("start_us", True, "Start, on the render host's clock (time_origin_us)."),
    Field("duration_us", True, "Duration."),
    Field("blocking_us", False, "long-animation-frame: blockingDuration."),
    Field("render_start_us", False, "long-animation-frame: renderStart."),
    Field("style_layout_start_us", False, "long-animation-frame: styleAndLayoutStart."),
    Field("time_origin_us", True, "performance.timeOrigin of the render host's realm, in whole us:"
                                  " the clock of the times above."),
    Field("t_host_ns", True, "Session clock when the entry's batch reached the runtime."),
), "Long tasks of the stimulus window's main thread (render.report long_tasks), one JSON object"
   " per line, in the order received: the second input of the gate analysis.")

TABLE_SPECS = {LICKS: LICKS_SPEC, POSES: POSES_SPEC, FRAMES: FRAMES_SPEC, TRIALS: TRIALS_SPEC}
LOG_SPECS = {EVENTS: EVENTS_SPEC, COMMANDS: COMMANDS_SPEC, LONG_TASKS: LONG_TASKS_SPEC}


def table_spec(file: str, header: list[str] | None = None) -> TableSpec:
    """The spec of a table by its file name; samples.tsv takes its axes and its lick channels from its
    header."""
    if file == SAMPLES:
        if header is None:
            raise ValueError("samples.tsv: the header gives the number of axes")
        return samples_spec(*(sum(name.startswith(prefix) for name in header)
                              for prefix in ("raw_", "lick_")))
    return TABLE_SPECS[file]
