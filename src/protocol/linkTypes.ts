// Generated from protocol/v1/*.schema.json by scripts/gen-link-types.mjs: do not edit.
// Regenerate with `npm run protocol:types`; test/frontend/protocol/linkTypes.test.ts fails
// when this file is stale. The schemas are normative (protocol/v1/SPEC.md); these types
// do not express their patterns and ranges, so validate with src/protocol/validate.js.

/**
 * Identifier of a world, zone, spawn, asset, experiment, device profile or software component: the
 * scene-file id grammar. No slash, no backslash, no .py name.
 */
export type Id = string

/**
 * The id of a request and the re of its reply: chosen by the requester, unique among its open
 * requests on one connection.
 */
export type RequestId = string

/**
 * Opaque session name chosen by the rig runtime, for example 2026-10-23T14-03-11Z_m12. It is a
 * name, not a folder: the runtime alone maps it to files.
 */
export type SessionId = string

/** A device's own id as its hello line reports it (device protocol v1, section 4.1). */
export type DeviceId = string

/** <major>.<minor> of this protocol, for example 1.0. */
export type ProtocolVersion = string

/**
 * Version of a program or library as it reports itself, for example 0.169.0, 44.7.0 or
 * 152.0.7444.59.
 */
export type SoftwareVersion = string

/**
 * 128-bit token as 32 lower-case hexadecimal digits: the operator's, or the session's (reserved;
 * checked from DPR-16a on).
 */
export type Token = string

/** SHA-256 digest as 64 lower-case hexadecimal digits. */
export type Sha256 = string

/**
 * JSON Pointer (RFC 6901) into a message, for example /data/samples/3/seq. Segments are property
 * names or array indices; no dot, colon or backslash, so a file path cannot pass as a pointer.
 */
export type Pointer = string

/**
 * Short human-readable text in one line: no control characters (U+0000 to U+001F, U+007F to
 * U+009F), no line or paragraph separator (U+2028, U+2029), no slash and no backslash (so no path
 * or URL), no .py name.
 */
export type Text = string

/**
 * How fast the ball of a rehearsal is to roll in one direction, as a part of its full speed: 50
 * cm/s forward and to the left, 120 degrees a second in a turn to the left; below 0 backwards, to
 * the right.
 */
export type PartOfFullSpeed = number

/** An sRGB colour as the experiment file writes it (ADR-0005 F3), for example #1a2b3c. */
export type Color = string

/**
 * An event of the task, named as in the experiment file (ADR-0005 F5): enter:<zone>, exit:<zone>,
 * timer:<timer> or world:switched; always for a transition that needs no event.
 */
export type TaskEventName = string

/**
 * A time in whole microseconds on a monotonic clock: perf_counter_ns() // 1000 in the rig runtime,
 * Math.round(performance.now() * 1000) in JavaScript, the unwrapped device clock for t_dev_us.
 * Never a wall-clock time.
 */
export type TimeUs = number

/** The envelope's t: when the sender sent the message, on the sender's own monotonic clock. */
export type MessageTime = TimeUs

/** A duration in whole microseconds. */
export type DurationUs = number

/** A non-negative integer that JSON carries exactly in every language (at most 2^53 - 1). */
export type Count = number

/**
 * Device-sample sequence number: uint32, wrapping from 4294967295 to 0 (device protocol v1, D3 and
 * section 7.2).
 */
export type Seq = number

/**
 * Teleport and reset counter (ADR-0002, Motion worker): 0 at session start, +1 at every teleport or
 * reset the motion worker applies.
 */
export type Epoch = number

/** A trial's number: from 1, counted over the session. */
export type TrialNumber = number

/**
 * Id of the world a record belongs to: an experiment may have several, and its task moves the agent
 * from one to another (plan item TS-09).
 */
export type WorldId = Id

/** A program and its version. */
export interface Software {
  impl: Id
  version: SoftwareVersion
}

/**
 * Versions of the components a client runs, by component id, for example {"electron": "44.7.0",
 * "three": "0.169.0", "rapier3d-compat": "0.14.0"} (the session record keeps them, plan item
 * DPR-08a).
 */
export type Versions = Record<string, SoftwareVersion>

/**
 * The motion device's profile and guarantee level, as the session record states them (device
 * protocol v1, sections 8.2 and 8.3).
 */
export interface MotionDevice {
  /**
   * How the runtime reads the device: the name of a device profile, for example v1 or legacy-v0.3.
   * The fields below say what the stream guarantees, whatever the name.
   */
  profile: Id
  /** What the session can claim about lost samples. */
  completeness: 'counted' | 'inferred' | 'received'
  /** What the session can claim about corrupted samples. */
  integrity: 'crc8' | 'parse-only'
  /** Who numbered the samples: the device, or the runtime as they arrived. */
  seq_source: 'device' | 'host'
  /** Whose clock t_dev_us is: the device's, or the runtime's at receipt. */
  time_source: 'device' | 'host'
  /** Declared sample period. */
  period_us: number
  /** Number of raw count axes per sample. */
  n_axes?: number
  /** The device's own id, when its hello line gave one. */
  device_id?: DeviceId
}

/** The colliders and zones that the motion worker has built. */
export interface CollidersProvenance {
  /** The program that made them of the scene, with its number. */
  builder: Text
  /**
   * SHA-256 of the canonical JSON (RFC 8785) of an object that has the collider manifest of every
   * world by the world's id; for a v0 maze, of its manifest.
   */
  sha256: Sha256
}

/**
 * What makes poses and events of the samples. The version of the physics is in versions, as
 * rapier3d-compat.
 */
export interface MotionProvenance {
  /**
   * The motion core, with the mover and the task engine on it, and its number: another one as soon
   * as the same samples give other poses or events.
   */
  core: Text
  /**
   * Whether the validation of ADR-0001 covers these settings: it was run at an eye height of 3.7
   * only.
   */
  validated: boolean
  /**
   * By name, with the unit as its last part: the eye height, the agent's body and the longest step.
   */
  settings: Record<string, number>
  colliders: CollidersProvenance
}

/**
 * The table of planned trials. All that an experiment leaves to chance is drawn into it before the
 * session begins (ADR-0005 F8).
 */
export interface TrialsProvenance {
  /** How many they are. */
  planned: Count
  /**
   * The seed that they were drawn from. Absent if nothing in them is drawn and the file has none.
   */
  seed?: Count
  /** Of the canonical JSON of the table. */
  sha256: Sha256
}

/**
 * The hashes are of canonical JSON (RFC 8785), so that they do not depend on how a file is written
 * down (ADR-0005 F9).
 */
export interface CompiledProvenance {
  /** The version of the experiment format that the file names, for example 1.1. */
  format_version: ProtocolVersion
  /** The scene compiler, with its number. */
  compiler: Text
  /** Of the experiment file. */
  source_sha256: Sha256
  /** Of the compiled form: worlds, looks, task and trials. */
  sha256: Sha256
  /** The planned trials. Absent if the experiment plans none. */
  trials?: TrialsProvenance
}

export interface HelloDataBase {
  /** Protocol name. */
  protocol: 'three-maze/link'
  /** The highest version of this protocol the client speaks, for example 1.0. */
  version: ProtocolVersion
  /**
   * motion: the motion worker of the scene window (at most one per session). monitor: an observer
   * such as the control window.
   */
  role: 'motion' | 'monitor'
  /** The client program and its version. */
  client: Software
  /**
   * The session the client was started for. Required for role motion: the runtime refuses a motion
   * client of another session.
   */
  session?: SessionId
  /**
   * Versions of the components the client runs (renderer, physics, browser engine), for the session
   * record. Required for role motion.
   */
  versions?: Versions
  /** From role motion: the code and the settings that move the agent, for the session record. */
  motion?: MotionProvenance
  /**
   * From role motion: what the scene compiler made of the experiment file, for the session record.
   * Absent if the scene was not opened from one.
   */
  compiled?: CompiledProvenance
  /**
   * From role motion: what the operator chose for settings of the experiment before the session, by
   * the ids of their variables, for the session record. The compiled form starts with these values.
   * Empty if everything starts as in the file.
   */
  settings?: Record<string, number>
  /**
   * Reserved for plan item DPR-16a: the session token the runtime handed to the client. Runtimes
   * before DPR-16a ignore it.
   */
  token?: Token
  /**
   * From a monitor that is to operate the session: the operator's token, which the runtime was
   * started with. Without it, or with a wrong one, the monitor may only look on (SPEC.md section 5,
   * C6).
   */
  operator_token?: Token
}

export type HelloData = HelloDataBase & (
  | {
      role: 'motion'
      session: SessionId
      versions: Versions
    }
  | { role: 'monitor' }
)

/**
 * Client to runtime, the first message on a connection (SPEC.md section 5). A request: the runtime
 * answers with welcome or error.
 */
export interface HelloMessage {
  type: 'hello'
  t: MessageTime
  id: RequestId
  data: HelloData
}

export interface WelcomeDataBase {
  protocol: 'three-maze/link'
  /**
   * The version both sides use from now on: the hello's major version with the lower of the two
   * minor versions.
   */
  version: string
  /** The role granted, the one the hello asked for. */
  role: 'motion' | 'monitor'
  /** Name the runtime gives this connection in its logs. */
  client_id: Id
  /** The rig runtime program and its version. */
  runtime: Software
  /**
   * Heartbeat interval: each side sends a heartbeat on a timer of this period (SPEC.md section 6).
   */
  heartbeat_ms: 20
  /**
   * When the runtime has heard nothing of the motion client for longer than this, it closes the
   * valve, and the open trial does not count (SPEC.md B2).
   */
  watchdog_ms: 100
  /** The epoch the client starts with: 0 for a new session. */
  epoch: Epoch
  /** The current session, if one is configured. Required for role motion. */
  session?: SessionId
  /** The world the session starts in; the task may switch to others. Required for role motion. */
  world?: WorldId
  /** The motion device and the guarantees its samples carry. Required for role motion. */
  device?: MotionDevice
  /**
   * To a monitor: true if it may operate the session, that is send command; false or absent if it
   * may only look on (SPEC.md section 5, C6).
   */
  operator?: boolean
}

export type WelcomeData = WelcomeDataBase & (
  | {
      role: 'motion'
      session: SessionId
      world: WorldId
      device: MotionDevice
    }
  | { role: 'monitor' }
)

/** Runtime to client: the reply to an accepted hello (SPEC.md section 5). */
export interface WelcomeMessage {
  type: 'welcome'
  t: MessageTime
  re: RequestId
  data: WelcomeData
}

/**
 * From the motion client of a rehearsal: how the ball is to roll for the next 0.5 s, unless the
 * next heartbeat says otherwise, in parts of full speed (SPEC.md, Rehearsal).
 */
export interface HeartbeatDrive {
  /**
   * walker: the walker, which counts only while the session.state says that it is the driver. keys:
   * a person at the window of the stimulus.
   */
  by: 'walker' | 'keys'
  forward: PartOfFullSpeed
  left: PartOfFullSpeed
  turn: PartOfFullSpeed
  /**
   * Of a person with the mouse (by keys): what the mouse has turned the agent by in all since the
   * window of the stimulus opened, rad, to the left. The ball turns at once, however far, by what
   * of it is in no sample yet, so that nothing is lost or counted twice.
   */
  look?: number
}

export interface HeartbeatData {
  /**
   * Heartbeat number on this connection and in this direction: 0 for the first, then +1 for each,
   * so a receiver can count missing heartbeats.
   */
  n: Count
  /**
   * From the motion client: the last sample it has processed. From the runtime: the last sample it
   * has sent. Absent before the first sample.
   */
  last_seq?: Seq
  /** From the motion client: its current epoch. */
  epoch?: Epoch
  drive?: HeartbeatDrive
}

/**
 * Both directions, on a timer of period heartbeat_ms (20 ms) from welcome until the connection
 * closes (SPEC.md section 6). By them each side knows that the other is there (B2).
 */
export interface HeartbeatMessage {
  type: 'heartbeat'
  t: MessageTime
  data: HeartbeatData
}

/**
 * What a person writes for whoever reads the log: one line of up to 500 characters of any kind,
 * slashes and quotes among them, but no control character (U+0000 to U+001F, U+007F to U+009F) and
 * no line or paragraph separator (U+2028, U+2029).
 */
export type Remark = string

/**
 * Where the motion client is to read a value: a variable of the task, a parameter, or a factor of
 * the trial.
 */
export type ValueSource = {
  var: Id
} | {
  param: Id
} | {
  factor: Id
}

/**
 * The new value of a variable, or what is added to it. A text is one that the protocol can carry
 * (Text), or empty.
 */
export type AssignedValue = Text | '' | number | boolean | ValueSource | {
  add: number | ValueSource
}

/**
 * What is seen of the switch: a cut, or one colour (blank) or a fade through it that lasts for some
 * seconds.
 */
export type SwitchTransition = {
  type: 'cut'
} | {
  type: 'blank' | 'fade'
  duration: number
  color?: Color
  motion?: 'freeze' | 'continue'
}

/**
 * One action: an object with exactly one key, its name. note, mark and prime are the rig runtime's
 * own, and so are drive and walker, which only a rehearsal takes (SPEC.md, Rehearsal); press is for
 * the buttons that an experiment offers; the others are the actions of an experiment file, format
 * 1.1, written as there (schema/experiment-v1.schema.json).
 */
export interface OperatorAction {
  /** Writes a remark of the operator into the session's log. */
  note?: {
    text: Remark
  }
  /**
   * Marks this moment in the session's log, with a name for marks of one kind if there are several.
   */
  mark?: {
    label?: Id
  }
  /** Ends the session. */
  endSession?: Record<string, never>
  /**
   * Gives one reward: for how many milliseconds the valve is to be open, or how many microlitres
   * are to be given.
   */
  reward?: {
    durationMs: number | ValueSource
  } | {
    volumeUl: number | ValueSource
  }
  /** Opens the valve for so many milliseconds to flush its line. It is no reward. */
  prime?: {
    durationMs: number
  }
  /**
   * In a rehearsal: rolls the ball for the next 0.5 s, in parts of full speed. All of them 0: it
   * stops.
   */
  drive?: {
    forward: PartOfFullSpeed
    left: PartOfFullSpeed
    turn: PartOfFullSpeed
  }
  /** In a rehearsal: lets the walker roll the ball, or stops it. */
  walker?: {
    on: boolean
  }
  /**
   * Presses the button of this name, which the experiment offers (its task.buttons): the task does
   * what the file says for it.
   */
  press?: Id
  /** Puts the agent on the spawn of this name, in the world it is in. */
  teleport?: Id
  /**
   * true: the animal's running no longer moves the agent. false: it does again, unless the task
   * holds it too.
   */
  freeze?: boolean
  /** blank: the screen is black. on: it shows the world again, unless the task blanks it too. */
  display?: 'blank' | 'on'
  /** Sets variables of the task, or adds to numbers: up to 32 at once. */
  set?: Record<string, AssignedValue>
  /** Starts the next trial, or ends the open one with an outcome. */
  trial?: 'start' | {
    end: Id
  }
  /** Starts a timer of the task for a number of seconds or milliseconds, or stops one. */
  timer?: {
    start: Id
    duration: number | ValueSource
  } | {
    start: Id
    durationMs: number | ValueSource
  } | {
    cancel: Id
  }
  /**
   * Puts the agent into another world, at once on its spawn start or as the object says. keep pose:
   * it stays where it is, if it has room there.
   */
  switchWorld?: Id | {
    world: Id | ValueSource
    keep?: 'none' | 'pose'
    spawn?: Id
    transition?: SwitchTransition
  }
}

export interface CommandData {
  action: OperatorAction
  /**
   * Do it as soon as this sample has been applied. Without it, and for a sample that is past: now,
   * after the last one applied.
   */
  apply_seq?: Seq
  /**
   * The trial that had started last when the operator asked (telemetry.task.trial of
   * session.state), or 0 if none had. If another one has started when it is to be done, it is
   * refused.
   */
  trial?: Count
}

/**
 * Monitor to runtime, and runtime to the motion client: a request to do one action for an operator
 * (SPEC.md section 13). The answer is ack, or error with code refused or no_answer.
 */
export interface CommandMessage {
  type: 'command'
  t: MessageTime
  id: RequestId
  data: CommandData
}

export interface AckData {
  /**
   * In the answer to a command: the last sample that had been applied when it was done; absent if
   * none had.
   */
  applied_seq?: Seq
  /**
   * In the answer to a reward or a flush, which comes once the valve has closed: its number in the
   * session (event output).
   */
  cmd_id?: Count
  /** In the same: truncated if the valve closed too early. */
  outcome?: 'done' | 'truncated'
  /** In the same: how long the valve was open; null if nobody has measured it. */
  width_us?: DurationUs | null
}

/** Either direction: the reply to a request that was carried out (SPEC.md section 12). */
export interface AckMessage {
  type: 'ack'
  t: MessageTime
  re: RequestId
  data: AckData
}

export interface ErrorData {
  /** What went wrong; SPEC.md section 12 lists the codes and what the receiver does. */
  code:
    | 'bad_json'
    | 'bad_message'
    | 'unknown_type'
    | 'version_mismatch'
    | 'unauthorized'
    | 'role_conflict'
    | 'session_mismatch'
    | 'not_permitted'
    | 'refused'
    | 'no_answer'
    | 'internal'
  /** One line for people and agents, without paths. */
  message: Text
  /** For bad_message: where in the offending message the first problem is. */
  path?: Pointer
}

/**
 * Either direction: the reply to a request that was refused (with re), or a report about a message
 * that had no id (without re) (SPEC.md section 12).
 */
export interface ErrorMessage {
  type: 'error'
  t: MessageTime
  re?: RequestId
  data: ErrorData
}

/** What the lick sensors of the motion device say. Absent if the rig records no licks. */
export interface TelemetryLicks {
  /** Contacts that have begun, on all lick channels. */
  count: Count
  /** 1 while there is contact on any of them, else 0. */
  level: 0 | 1
}

/** The latest pose the runtime received, for display only. */
export interface TelemetryPose {
  seq: Seq
  /** The world the pose is in, whose coordinates these are. */
  world?: WorldId
  x: number
  feet_y?: number
  z: number
  yaw: number
}

/**
 * The value of a variable, a parameter or a factor. A text is one that the protocol can carry
 * (Text), or empty; null: there is no value.
 */
export type TaskValue = Text | '' | number | boolean | null

/** Values by the names the experiment file gives them. */
export type TaskValues = Record<string, TaskValue>

/**
 * Where the experiment's task is, as its events have told so far (SPEC.md section 10). Absent in a
 * session without a task, and before the first of them.
 */
export interface TelemetryTask {
  /**
   * The world the agent is in: after a switch the new one at once, whatever is still seen of the
   * old.
   */
  world: WorldId
  /** The state the task is in; absent until it has told one. */
  state?: Id
  /**
   * The trial that is open or, between two trials, the one that ended last; absent before the
   * first.
   */
  trial?: TrialNumber
  /** The block of that trial; absent for a trial that is not planned. */
  block?: Id
  /** When the open trial started, on the runtime's clock; absent while none is open. */
  trial_since_us?: TimeUs
  /**
   * The spawn on which the agent was put last in this world by the task or by a switch between
   * worlds; absent if it never was: then it began on the spawn start, or this world has come around
   * it.
   */
  spawn?: Id
  /**
   * The task's variables with their values now, as far as it has told them: all of them from the
   * first trial on.
   */
  variables?: TaskValues
  /**
   * What an operator has set settings to that count from the next trial on; absent if nothing
   * waits.
   */
  waits?: TaskValues
  /**
   * The size of the last reward that the task asked for, as its event has it; absent before the
   * first.
   */
  reward?: {
    duration_ms: number
  } | {
    volume_ul: number
  }
  /** Who holds the agent, so that the animal's running does not move it; absent if nobody does. */
  held_by?: ('operator' | 'task' | 'transition')[]
  /** Who keeps the screen black; absent if nobody does. */
  black_by?: ('operator' | 'task')[]
}

/**
 * The rig's valve, also in the final state of a session, after which nobody can close it any more.
 */
export interface TelemetryValve {
  /** Whether the rig has one. */
  available: boolean
  /** Why not. */
  reason?: Text
  /** A pulse is being given. */
  open?: boolean
  /** true as long as nobody knows that the valve has closed: somebody has to look at it. */
  may_be_open?: boolean
}

/**
 * The rewards that were given so far, those of the task and of an operator, and how much water that
 * was. A flush of the line is not in it. Absent on a rig without a valve.
 */
export interface TelemetryWater {
  /** How long the valve was open for them, one that was cut short included. */
  open_us: DurationUs
  /**
   * How much water came, by the calibration of the valve in the rig file. Absent without one, and
   * once there was a pulse of which it does not tell that.
   */
  volume_ul?: number
  /** Rewards of the task whose outcome is done. */
  rewards: Count
  /** The same of an operator. */
  manual: Count
  /**
   * Of so many of them nobody has measured how long the valve was open: they are in open_us as long
   * as they were asked for. Absent if there is none.
   */
  unmeasured?: Count
  /**
   * So many rewards of the task were refused: the valve has not opened for them. Absent if there is
   * none.
   */
  refused?: Count
}

/**
 * What may still be asked of the valve, by the limits of the rig file (SPEC.md, section 13, Water).
 * Absent on a rig without a valve.
 */
export interface TelemetryWaterLimits {
  /** The longest that a reward may open the valve. */
  longest_us: DurationUs
  /** So long the valve stays closed between two pulses. */
  gap_us: DurationUs
  /** So long it may be open in the whole session, flushes of the line included. */
  most_us: DurationUs
  /** How much is left of that, besides what is still to be given. */
  left_us: DurationUs
  /**
   * The least and the most that a reward in microlitres may be, by the calibration of the valve and
   * the longest pulse. Absent without a calibration that reaches into that.
   */
  volumes_ul?: number[]
}

/**
 * Numbers for the control window (plan items DPR-20, REN-6), about every 100 ms. Every field is
 * optional: a runtime sends what it has. Counters count from the start of the session.
 */
export interface Telemetry {
  /** Device samples received. */
  samples?: Count
  /** Samples received per second over the last second. */
  sample_rate_hz?: number
  /** How long ago the last sample was received; absent before the first. */
  sample_age_us?: DurationUs
  /**
   * Sequence gaps (device protocol v1, H3); this and samples_lost are absent for a device whose
   * losses nobody can see (completeness received).
   */
  seq_gaps?: Count
  /** Samples counted or inferred as lost. */
  samples_lost?: Count
  /** Device lines rejected by their checksum. */
  crc_errors?: Count
  /** Device lines rejected for any other reason. */
  parse_errors?: Count
  licks?: TelemetryLicks
  /** idle: not streaming; streaming: samples arrive; fault: the stream failed. */
  device_state?: 'idle' | 'streaming' | 'fault'
  /** How much of the session's tables and logs is on the disk, in bytes. */
  bytes_on_disk?: Count
  /** Trials ended. */
  trials?: Count
  /**
   * How often the agent has fallen off a floor: it has none under it, and has sunk by 0.3 cm or
   * more. One whose middle is less than half a cm beyond an edge rests on it.
   */
  falls?: Count
  /**
   * The way of the agent from pose to pose, without teleports and switches of worlds: path_cm of
   * the session's record.
   */
  distance_cm?: number
  /**
   * Rewards that the task or an operator asked for, whatever became of them: one that was refused
   * counts.
   */
  rewards_commanded?: Count
  /** Rewards that were given: of those asked for, the ones whose outcome is done. */
  rewards_acknowledged?: Count
  /** Frames in the render host's frame log. */
  frames?: Count
  /** Late frame intervals so far (ADR-0003, Decision 2 counting rule). */
  late_frames?: Count
  /** The display-based frame-clock check (ADR-0003 1d): pending until its 5 s self-test ends. */
  clock_check?: 'pending' | 'pass' | 'fail'
  /**
   * Frames per second as the frame-clock check has measured them last (median_hz); absent before
   * its first result.
   */
  frame_rate_hz?: number
  pose?: TelemetryPose
  /** How long ago the last pose was received; absent before the first. */
  pose_age_us?: DurationUs
  task?: TelemetryTask
  valve?: TelemetryValve
  water?: TelemetryWater
  water_limits?: TelemetryWaterLimits
}

export interface EnteredState {
  state:
    | 'configured'
    | 'armed'
    | 'running'
    | 'stopping'
    | 'complete'
    | 'aborted'
  /** When it was entered, on the runtime's clock. */
  t_us: TimeUs
  /** Of stopping, who or what has ended the session; of aborted, why. */
  reason?: Text
}

/** Where the agent was: one of its poses. */
export interface Position {
  /**
   * When, on the runtime's clock: as far apart as the samples of the poses are on the device clock.
   */
  t_us: TimeUs
  world: WorldId
  /** The trial that was open; absent if none was. */
  trial?: TrialNumber
  x: number
  feet_y: number
  z: number
  yaw: number
}

export interface EventDataBase {
  /**
   * Of the motion core: zone: the agent's centre crossed a zone boundary. fall: no floor under the
   * agent. land: back on a floor. teleport_applied: a teleport or reset took effect. seq_gap:
   * samples were lost before this one. guard: the overlap guard of ADR-0001 R6 recovered or undid a
   * move. Of the task (plan item TS-14): task_state: it entered a state. task_event: an event it
   * could react to. timer: a timer was started or cancelled. variables, display, freeze, reward: an
   * action of these. world_switch: it sends the agent to another world. trial_start, trial_end: a
   * trial. trial_ignored: a trial action that changed nothing. task_fault: a mistake in the
   * experiment stopped it. task_end: its last event. Of a rehearsal: walker: the walker cannot get
   * on. Of the runtime: output: what came of a reward or a flush, once the valve has closed.
   * trial_void: a trial does not count, however it ends.
   */
  kind:
    | 'zone'
    | 'fall'
    | 'land'
    | 'teleport_applied'
    | 'seq_gap'
    | 'guard'
    | 'task_state'
    | 'task_event'
    | 'timer'
    | 'variables'
    | 'display'
    | 'freeze'
    | 'reward'
    | 'world_switch'
    | 'trial_start'
    | 'trial_end'
    | 'trial_ignored'
    | 'task_fault'
    | 'task_end'
    | 'walker'
    | 'output'
    | 'trial_void'
  /**
   * The sample the event belongs to; for teleport_applied, the last sample processed before the
   * teleport.
   */
  seq: Seq
  /**
   * The epoch in force at the event: of a world_switch the one it ends, of the teleport_applied
   * after it the one it begins, of a crossing that came too late (stale) its own.
   */
  epoch: Epoch
  /** t_dev_us of sample seq. */
  t_dev_us: TimeUs
  /**
   * The world it happened in (SPEC.md, V1): for a zone, in enter: and exit: of a task_event too,
   * the zone's own; for world_switch the one left; for trial_end the one the trial took place in.
   */
  world: WorldId
  /**
   * Who caused it, if neither the task nor the animal did (SPEC.md, V5). operator: somebody who
   * watches the session and stepped in. An output always says who asked for it, the task too.
   */
  source?: 'operator' | 'task'
  /**
   * The button of the experiment that the operator has pressed, on the events of its actions and on
   * the output of a reward among them; source is then operator (SPEC.md, V5).
   */
  button?: Id
}

export interface TaskTimerBase {
  /** start or cancel; that it fired is a task_event. */
  edge: 'start' | 'cancel'
  /** The timer's id. */
  timer: Id
}

export type TaskTimer = TaskTimerBase & (
  | {
      edge: 'start'
      /** When it is due, on the device clock. */
      due_us: TimeUs
    }
  | {
      edge: 'cancel'
      /** false: it was not running, and nothing changed. */
      running: boolean
    }
)

export interface TaskRewardBase {
  /**
   * The trial it belongs to: the open one or, between two trials, the one that ended last; null
   * before the first.
   */
  trial: TrialNumber | null
}

/**
 * One reward the task asks the rig for: how long the valve is to be open, or how much is to be
 * given, never both.
 */
export type TaskReward = TaskRewardBase & (
  | {
      /** Milliseconds. */
      duration_ms: number
      volume_ul?: never
    }
  | {
      /** Microlitres. */
      volume_ul: number
      duration_ms?: never
    }
)

export interface WorldTransitionBase {
  /**
   * cut: the new world at once. blank: one colour for a while. fade: the old world fades to a
   * colour and the new one out of it.
   */
  type: 'cut' | 'blank' | 'fade'
}

/**
 * What is seen of a switch between worlds. The agent is in the new world at once, whatever it is.
 */
export type WorldTransition = WorldTransitionBase & (
  | { type: 'cut' }
  | {
      type: 'blank' | 'fade'
      /** How long it lasts, on the device clock. */
      duration_us: DurationUs
      color: Color
      /**
       * freeze: the animal's running does not move the agent until it is over. continue: it does.
       */
      motion: 'freeze' | 'continue'
    }
)

export type EventData = EventDataBase & (
  | {
      kind: 'zone'
      /** The zone's id. */
      zone: Id
      /** enter or exit. */
      edge: 'enter' | 'exit'
      /**
       * move: the agent's own motion. teleport: a teleport moved the agent across the boundary;
       * world_switch: the task put the agent into another world, out of the zones of the old one or
       * into those of the new one. Events of the last two carry the new epoch and are not behaviour
       * (ADR-0002, Stamps).
       */
      cause: 'move' | 'teleport' | 'world_switch'
      source?: 'operator'
    }
  | {
      kind: 'fall' | 'land'
      source?: 'operator'
    }
  | {
      kind: 'teleport_applied'
      /**
       * The spawn point teleported to, if the teleport named one: every teleport of a task does,
       * and every switch to another world but one that has kept the agent's place.
       */
      spawn?: Id
      x: number
      feet_y: number
      z: number
      yaw: number
      source?: 'operator'
    }
  | {
      kind: 'seq_gap'
      /** Samples lost between the previous sample and this one (the sample's gap). */
      lost: number
      source?: 'operator'
    }
  | {
      kind: 'guard'
      /**
       * recovered: the move was redone and the agent moved; undone: the move was dropped (ADR-0001
       * R6).
       */
      result: 'recovered' | 'undone'
      source?: 'operator'
    }
  | {
      kind: 'task_state'
      /** The state entered. */
      state: Id
      /** The state left; null when the task started. */
      from: Id | null
      source?: 'operator'
    }
  | {
      kind: 'task_event'
      /**
       * What happened: a zone entered or left, a timer that fired, the end of a transition between
       * worlds, or a transition that needs no event.
       */
      event: TaskEventName
      /** The state the task was in; null before its first. */
      state: Id | null
      /**
       * The transition taken, by its index in the state's list for this event, from 0; null if none
       * was.
       */
      transition: Count | null
      /**
       * For enter and exit: as in the zone event. Only crossings with cause move, and exits that an
       * operator caused, are given to the task.
       */
      cause?: 'move' | 'teleport' | 'world_switch'
      /**
       * true: a crossing of the same sample that still waited when the task moved the agent
       * elsewhere: logged with its own epoch, the old one, and not given to the task.
       */
      stale?: true
      /**
       * When a timer or a transition between worlds was due, on the device clock. The event comes
       * at the first sample whose t_dev_us is at least that.
       */
      due_us?: TimeUs
      source?: 'operator'
    }
  | {
      kind: 'timer'
      source?: 'operator'
    } & TaskTimer
  | {
      kind: 'variables'
      /** The variables that were set, with their values now. */
      values: TaskValues
      /**
       * They have these values with the start of the next trial, whose event says so, and not yet:
       * an operator has set settings that apply from there on.
       */
      waits?: true
      source?: 'operator'
    }
  | {
      kind: 'display'
      /**
       * blank: the screen shows black. on: it shows the world again, unless the other one, the task
       * or the operator, still asks for black (SPEC.md, V5).
       */
      display: 'blank' | 'on'
      source?: 'operator'
    }
  | {
      kind: 'freeze'
      /**
       * true: the animal's running moves the agent no more, from the next sample on. false: it does
       * again, unless the other one, the task or the operator, still holds the agent (SPEC.md, V5).
       */
      freeze: boolean
      source?: 'operator'
    }
  | {
      kind: 'reward'
      source?: 'operator'
    } & TaskReward
  | {
      kind: 'world_switch'
      /** The world left. */
      from: WorldId
      /** The world the agent is in from the next sample on; the same one again is possible. */
      to: WorldId
      /**
       * The spawn of the new world it stands on. Absent: it has stayed where it was, by the
       * coordinates of the new world.
       */
      spawn?: Id
      transition: WorldTransition
      /**
       * When the transition ends, on the device clock, unless another switch takes its place; null
       * for a cut.
       */
      due_us: TimeUs | null
      source?: 'operator'
    }
  | {
      kind: 'trial_start'
      trial: TrialNumber
      /** Its block; null for a trial that is not planned. */
      block: Id | null
      /** The parameters of its block. */
      params: TaskValues
      /** The values drawn or planned for this trial. */
      factors: TaskValues
      /** Every variable of the task, after the reset at the start of the trial. */
      variables: TaskValues
      source?: 'operator'
    }
  | {
      kind: 'trial_end'
      trial: TrialNumber
      /** Its block; null for a trial that is not planned. */
      block: Id | null
      /** The outcome the task gave; null if it started the next trial without ending this one. */
      outcome: Id | null
      /**
       * What the experiment records of every trial (record.perTrial): its variables as they are at
       * its end, its factors, and the parameters of its block or of the world it took place in;
       * null where the trial has no such value.
       */
      values: TaskValues
      source?: 'operator'
    }
  | {
      kind: 'trial_ignored'
      /** What the task asked for. */
      request: 'start' | 'end'
      /** Why nothing changed: no trial is open, or the session is ending. */
      reason: Text
      source?: 'operator'
    }
  | {
      kind: 'task_fault'
      /** What is wrong in the experiment. */
      message: Text
      /** The state the task was in; null before its first. */
      state: Id | null
      source?: 'operator'
    }
  | {
      kind: 'task_end'
      /**
       * endSession: the task's own action. maxTrials, maxDuration, whenBlocksDone: a condition of
       * the experiment's end. stopped: from outside; three-maze's motion worker never sends it,
       * since a session that something else than its task ends has no task_end. fault: the
       * task_fault before it.
       */
      reason:
        | 'endSession'
        | 'maxTrials'
        | 'maxDuration'
        | 'whenBlocksDone'
        | 'stopped'
        | 'fault'
      /** The trial that was still open, if any. */
      trial: TrialNumber | null
      source?: 'operator'
    }
  | {
      kind: 'walker'
      /**
       * stuck: it walked, and came no nearer. no_way: no way leads there. nothing_to_do: the task
       * waits for nothing that an animal could do. fell: it has run off the floor. silent: the
       * program that has the walker does not answer any more.
       */
      trouble: 'stuck' | 'no_way' | 'nothing_to_do' | 'fell' | 'silent'
      /** The zone it was going to, if it was one. */
      zone?: Id
      /** true: nothing it can do leads on, and it stands. false: it tries something else. */
      gave_up: boolean
      source?: 'operator'
    }
  | {
      kind: 'output'
      /** Its number in the session; commands.jsonl has the request and the outcome under it. */
      cmd_id: Count
      /** reward, or prime: a flush of the valve's line. */
      action: 'reward' | 'prime'
      /**
       * done; truncated: the valve closed too early, because the session ended or its device did
       * not hold it open; refused, by the limits of the rig file or by the device: it has not
       * opened; failed, unresolved: nobody knows how much water came.
       */
      outcome: 'done' | 'truncated' | 'refused' | 'failed' | 'unresolved'
      /**
       * How long the valve was open, as the device or the runtime has measured it; null if nobody
       * has.
       */
      width_us: DurationUs | null
      /**
       * How long it was to be open; null if nobody could say, as of a volume without a calibration
       * of the valve.
       */
      commanded_us: DurationUs | null
      /**
       * How much water came, by the calibration of the valve in the rig file; absent without one.
       */
      volume_ul?: number
      /** The trial that a reward of the task belongs to; an operator's belongs to none. */
      trial?: TrialNumber
      /** Why, if it is not done, or that it had to wait for the valve. */
      reason?: Text
      source: 'operator' | 'task'
    }
  | {
      kind: 'trial_void'
      trial: TrialNumber
      /**
       * worker_silent: nothing was heard of the motion worker for too long (SPEC.md, B2);
       * samples_silent: no sample came from the ball (S4): in both the animal ran in front of a
       * picture that stood still. picture_lost: the session has lost its picture in it (R5).
       */
      reason: 'worker_silent' | 'samples_silent' | 'picture_lost'
      /**
       * How long nothing had been heard when the trial became void; the silence may go on. Absent
       * for picture_lost.
       */
      silent_us?: TimeUs
      source?: 'operator'
    }
)

/** What an operator asked for, and what became of it, as events.jsonl has it. */
export interface ToldRequest {
  /** The monitor that asked, by the client_id of its welcome. */
  client: Id
  /** The id of its command. */
  id: RequestId
  action: OperatorAction
  apply_seq?: Seq
  /** The trial that the command was meant for (its trial). */
  for_trial?: Count
  /**
   * How long it had been on its way when the runtime took it, if that was 0.1 s or more (SPEC.md,
   * O7).
   */
  waited_us?: DurationUs
  outcome: 'done' | 'refused' | 'no_answer'
  /** Why it was refused, or why nobody knows. */
  reason?: Text
  /** true: the answer of the motion client came after the monitor had been told no_answer. */
  late?: true
  /** The sample after which it was done. */
  seq?: Seq
}

/** An alarm of the session: something that puts its data at risk, or the animal. */
export interface ToldAlarm {
  /** The part of the runtime that raised it, for example link. */
  source: Id
  /** Which alarm it is, for a program (docs/data-format-v1.md, section 5). */
  code?: Id
  /** The same for a person. */
  reason: Text
  /** The file, the device or the world that it is about, if it is about one. */
  about?: Text
}

/**
 * A diagnostic message that a device has sent; or, without a device, a warning of the runtime: that
 * an earlier session has crashed.
 */
export interface ToldWarning {
  /** Its name in the rig file. */
  device?: Text
  code: Text
  message: Text
}

/**
 * Something that has happened in the session: exactly one of event, request, alarm and warning says
 * what.
 */
export interface ToldEvent {
  /** Its number: 1 for the first that monitors are told of a session, then one more for each. */
  n: number
  /** When it reached the runtime or happened there, on the runtime's clock. */
  t_us: TimeUs
  /**
   * The trial that was open then or, between two trials, the one that had ended last; absent before
   * the first.
   */
  trial?: TrialNumber
  /** Of a trial_end: how long the trial took, on the device clock. */
  lasted_us?: DurationUs
  /** An event of the motion client, as it came; or, of kind output, what has become of a reward. */
  event?: EventData
  request?: ToldRequest
  alarm?: ToldAlarm
  warning?: ToldWarning
}

export interface SessionStateDataBase {
  /**
   * The rig runtime's session state (plan item DPR-06a): idle -> configured -> armed -> running ->
   * stopping -> complete or aborted.
   */
  state:
    | 'idle'
    | 'configured'
    | 'armed'
    | 'running'
    | 'stopping'
    | 'complete'
    | 'aborted'
  /** The session; present in every state but idle. */
  session?: SessionId
  /**
   * The experiment, by the name of its file without .experiment.json. One that is no id (a letter
   * first, then letters, digits, '_', ':' or '-') has 'x_' before it and a '_' in the place of
   * every other character.
   */
  experiment?: Id
  /** Why the session is stopping or was aborted. */
  reason?: Text
  /**
   * The motion device's profile and guarantee level, as welcome gives it to the motion client; sent
   * from armed on, so that monitors show what the session can claim about lost samples (plan item
   * DPR-20).
   */
  device?: MotionDevice
  telemetry?: Telemetry
  /**
   * It is a rehearsal: every device of the rig is simulated, somebody rolls the ball in the place
   * of an animal, and no water comes (SPEC.md, Rehearsal). Absent in a session.
   */
  rehearsal?: true
  /**
   * In a rehearsal: who rolls the ball now. keys: a person. walker: the walker of the motion
   * client. Absent if nobody does.
   */
  driver?: 'keys' | 'walker'
  /** To a monitor: every state that the session has entered, the oldest first. */
  states?: EnteredState[]
  /**
   * To a monitor: who has ended the session, once somebody has. task: the experiment's own task,
   * also by a mistake in it. operator: somebody at a monitor. launcher: the program that started
   * the runtime, or its end. scene: it has gone or its picture stood still (SPEC.md, R5). Absent as
   * well if the session ended by itself, as one that cannot be armed.
   */
  ended_by?: 'task' | 'operator' | 'launcher' | 'scene'
  /**
   * To a monitor: the window that shows the stimulus. absent: its motion client has not come yet.
   * loading: it is connected. ready: its picture is ready (render.report ready). gone: it has left.
   */
  scene?: 'absent' | 'loading' | 'ready' | 'gone'
  /**
   * To a monitor: the serial port of the motion device, for example COM3, if it has one and an id
   * can name it.
   */
  port?: Id
  /**
   * To a monitor: the roles of the rig file whose device is only simulated. With motion no ball is
   * read; with reward no valve opens, and the rewards are recorded as if one did. Absent if every
   * device is a real one.
   */
  simulated?: Id[]
  /**
   * To a monitor: where the agent has been since the last telemetry, at most 20 a second, the
   * oldest first (SPEC.md, T3).
   */
  positions?: Position[]
  /**
   * To a monitor: what has happened since it was told last, the oldest first; in its first
   * session.state all that the runtime still has of the session (SPEC.md, T2).
   */
  events?: ToldEvent[]
}

export type SessionStateData = SessionStateDataBase & (
  | { state: 'idle' }
  | {
      state: 'configured' | 'armed' | 'running' | 'stopping' | 'complete' | 'aborted'
      session: SessionId
    }
)

/**
 * Runtime to every client: the session's state, sent after welcome, on every change, and with
 * telemetry about every 100 ms while a session is configured (SPEC.md section 7).
 */
export interface SessionStateMessage {
  type: 'session.state'
  t: MessageTime
  data: SessionStateData
}

/** One device sample. */
export interface Sample {
  seq: Seq
  /**
   * End of the sample's window on the unwrapped device clock (device protocol v1, H6), or the
   * runtime's clock at receipt when the device has none.
   */
  t_dev_us: TimeUs
  /**
   * The time d covers: t_dev_us minus the previous sample's, so longer than one period after a gap.
   */
  dt_us: number
  /**
   * Body-frame displacement [forward cm, left cm, dyaw rad] = C * raw, with the rig file's
   * calibration C; yaw positive counter-clockwise seen from above.
   */
  d: [number, number, number]
  /** Counts per sensor axis since the previous sample, before calibration. */
  raw: number[]
  /**
   * Bits 0-7: the device's flags byte, unchanged (bit 0 count_incomplete, bit 1 no_tracking). Bit 8
   * (256): dt_estimated, dt_us is an estimate, not a measured window: for a stream's first sample,
   * the declared period, or (seq + 1) times it when the first seq is above 0 (device protocol v1,
   * section 7.2). Bit 9 (512): dt_mismatch, the device's window length disagreed with its clock
   * (device protocol v1, H6). Bits 10-15: reserved, 0.
   */
  flags: number
  /** Samples lost just before this one (counted or inferred): 0 when none. */
  gap: number
}

export interface SampleBatchData {
  /**
   * device: seq is the device's own number, so a gap is a counted loss. host: the runtime numbered
   * the samples as they arrived (legacy-v0.3), so a gap can only be inferred from the device clock.
   */
  seq_source: 'device' | 'host'
  samples: Sample[]
}

/**
 * Runtime to the motion client: device samples in sequence order, each sent once (SPEC.md section
 * 8). One sample is the device sample of device protocol v1, section 7.2.
 */
export interface SampleBatchMessage {
  type: 'sample.batch'
  t: MessageTime
  data: SampleBatchData
}

/**
 * The agent after the motion core processed sample seq (ADR-0001 R1). Lengths in scene units (1
 * unit = 1 cm), +Y up; yaw 0 looks down -Z, positive counter-clockwise seen from above.
 */
export interface Pose {
  seq: Seq
  epoch: Epoch
  t_dev_us: TimeUs
  x: number
  /** Height of the agent's feet; the eye is at feet_y + eyeHeight (ADR-0001 R3). */
  feet_y: number
  z: number
  /** Heading in radians, as the motion core integrated it. */
  yaw: number
  /** The mover met a wall during this sample. */
  contact: boolean
  /** No floor under the agent after this sample (falling). */
  airborne: boolean
}

export interface PoseBatchData {
  /** The world of every pose in the batch: a batch never spans a world switch. */
  world: WorldId
  poses: Pose[]
}

/**
 * Motion client to runtime: one pose record per sample, in sequence order, about every 20 ms and
 * before any event of a later sample (SPEC.md section 9).
 */
export interface PoseBatchMessage {
  type: 'pose.batch'
  t: MessageTime
  data: PoseBatchData
}

/**
 * Motion client to runtime: one event of the motion core or of the task, stamped with the sample it
 * belongs to (SPEC.md section 10; ADR-0002, Stamps). Runtime to monitor: what came of an output
 * (output), and a trial that does not count (trial_void).
 */
export interface EventMessage {
  type: 'event'
  t: MessageTime
  data: EventData
}

export interface RenderReportDataBase {
  kind: 'ready' | 'frames' | 'long_tasks' | 'clock'
  /**
   * performance.timeOrigin of the render host's realm, in whole microseconds. It names the clock
   * domain of every *_us time in the report (the render host's performance.now()), which differs
   * from the motion worker's; it is not itself a timestamp.
   */
  time_origin_us: Count
}

/** A setting's value: a boolean, a number or a constant's name. */
export type RenderSetting = boolean | number | Id

export interface AssetHash {
  id: Id
  sha256: Sha256
}

/**
 * Sent once, after every world, material and texture is warmed up and before any trial (ADR-0003
 * 1b): from then on a rise in programs or textures is a fault the frame log flags.
 */
export interface RenderReady {
  /**
   * Which render host draws the stimulus: main (the scene window's main thread) or worker (an
   * OffscreenCanvas worker, ADR-0003 Decision 3).
   */
  host: 'main' | 'worker'
  /** Why the main-thread host is used although a worker host was asked for. */
  fallback_reason?: Text
  /** How long loading and warm-up took. */
  warmup_us: DurationUs
  /** renderer.info.programs.length after warm-up. */
  programs: Count
  /** renderer.info.memory.textures after warm-up. */
  textures: Count
  /** renderer.info.memory.geometries after warm-up. */
  geometries?: Count
  /** Drawing-buffer width in pixels. */
  canvas_width: number
  /** Drawing-buffer height in pixels. */
  canvas_height: number
  /** The renderer's pixel ratio. */
  pixel_ratio: number
  /** Refresh rate of the display the scene window is on, as Electron reports it. */
  refresh_hz?: number
  /**
   * Effective renderer settings by name, for example {"shadows": false, "toneMapping":
   * "NoToneMapping"} (plan item REN-3).
   */
  settings?: Record<string, RenderSetting>
  /**
   * Every asset the scene loaded, by id, with the SHA-256 of its bytes. The experiment file, if it
   * opened one, comes first and is called experiment.
   */
  assets?: AssetHash[]
}

/**
 * One requestAnimationFrame callback of the render host (ADR-0003 1d). Times are on the render
 * host's clock.
 */
export interface FrameRecord {
  /** Frame index: 0 for the first callback after ready, then +1 per callback. */
  frame: Count
  /** The callback's requestAnimationFrame timestamp. */
  t_raf_us: TimeUs
  /** performance.now() when the callback started. */
  t_start_us: TimeUs
  /** performance.now() when the callback returned. */
  t_end_us: TimeUs
  epoch: Epoch
  /**
   * The sample whose pose was drawn, or the earlier of two when the frame interpolated between
   * poses; of a frame that shows nothing of the world, the one that would have been. Absent before
   * the first pose.
   */
  seq?: Seq
  /** The later of the two samples when the frame interpolated between poses. */
  seq_next?: Seq
  /**
   * The device time the frame stands at: that of the drawn pose; but while a fade between two
   * worlds holds the last pose of the old one, it goes on. Absent before the first pose.
   */
  t_dev_us?: TimeUs
  /**
   * Bit 0 (1): the display was blanked, that is black: by the task or an operator, or at the first
   * sample because the task sent the agent elsewhere at once. Bit 1 (2): the agent was held, by the
   * task, an operator or a transition between two worlds. Bit 2 (4): document hidden. Bit 3 (8):
   * WebGL context lost, so that nothing was seen; the scene gives up then. Bit 4 (16): shader
   * programs or textures rose after ready. Bit 5 (32), veiled: the colour of a transition between
   * two worlds was in the picture. Bit 6 (64), covered: nothing but that colour was seen; bit 5 is
   * set as well. Bit 7 (128), looked: only in a rehearsal, the heading in the picture was not that
   * of the pose but that of a person's mouse, ahead of the ball (SPEC.md, Rehearsal).
   */
  flags: number
}

/** Frame-log records in frame order, at most 1 s of frames per batch (plan item REN-11). */
export interface RenderFrames {
  /**
   * The world of the poses that the frames stand at; a batch holds frames of one world only. How
   * much of it was seen, the flags of each frame say.
   */
  world: WorldId
  frames: FrameRecord[]
}

/**
 * One PerformanceObserver entry, or one of the app's own timed handlers above the threshold. Script
 * attribution is left out, because it holds file URLs.
 */
export interface LongTaskEntry {
  /**
   * longtask or long-animation-frame (PerformanceEntry.entryType), or handler (timed by the app).
   */
  entry: 'longtask' | 'long-animation-frame' | 'handler'
  /** PerformanceEntry.name, or the handler's name. */
  name?: Id
  t_start_us: TimeUs
  duration_us: DurationUs
  /** long-animation-frame: blockingDuration. */
  blocking_us?: DurationUs
  /** long-animation-frame: renderStart. */
  render_start_us?: TimeUs
  /** long-animation-frame: styleAndLayoutStart. */
  style_layout_start_us?: TimeUs
}

/** Long tasks the render host's main thread observed (plan item REN-12), in the order observed. */
export interface RenderLongTasks {
  entries: LongTaskEntry[]
}

/**
 * A result of the display-based frame-clock check (ADR-0003 1d; plan item REN-4): the 5 s self-test
 * after ready, then rolling results. It has no gain field.
 */
export interface RenderClockCheck {
  phase: 'self_test' | 'rolling'
  /**
   * Median frame rate within 1 % (at least 1 Hz) of the display's refresh rate, and spread under
   * 0.5 ms.
   */
  pass: boolean
  /** Frame intervals the result is based on. */
  intervals: Count
  /** 1 / median frame interval. */
  median_hz: number
  /** The display's refresh rate the median was compared with. */
  display_hz?: number
  /** 95th minus 5th percentile of the frame intervals. */
  spread_us: number
  /** Warning codes, for example not_primary_display. */
  warnings?: Id[]
}

export type RenderReportData = RenderReportDataBase & (
  | { kind: 'ready' } & RenderReady
  | { kind: 'frames' } & RenderFrames
  | { kind: 'long_tasks' } & RenderLongTasks
  | { kind: 'clock' } & RenderClockCheck
)

/**
 * Motion client to runtime: a report of the render host, which the motion worker forwards unchanged
 * (SPEC.md section 11; ADR-0003 1a: the stimulus window's main thread returns only its frame log
 * and clock reports). kind ready: the warm-up report; frames: a batch of the frame log; long_tasks:
 * long-task and long-animation-frame entries; clock: a frame-clock check result.
 */
export interface RenderReportMessage {
  type: 'render.report'
  t: MessageTime
  data: RenderReportData
}

/**
 * Any message of the three-maze/link protocol, version 1 (SPEC.md). Validate a received or sent
 * message against this schema; type selects the message's own schema.
 */
export type LinkMessage =
  | HelloMessage
  | WelcomeMessage
  | HeartbeatMessage
  | CommandMessage
  | AckMessage
  | ErrorMessage
  | SessionStateMessage
  | SampleBatchMessage
  | PoseBatchMessage
  | EventMessage
  | RenderReportMessage

/** The message types of version 1. */
export type LinkMessageType = LinkMessage['type']

/** The message of one type, for example MessageOfType<'event'>. */
export type MessageOfType<T extends LinkMessageType> =
  Extract<LinkMessage, { type: T }>
