"""
The closed loop that the hallway experiments (experiments/hallway01, 02 and 04) share.

An experiment is a file in experiments/ with a class named Experiment that holds what differs:

    from backend.src.hallway_base import HallwayExperiment


    class Experiment(HallwayExperiment):
        SCENE_NAME = 'two_rewards'
        TRIAL_END_Y = 60.0

        def reward_ms(self):
            if self.trial_number % 5 == 0:
                return 0  # every fifth trial is a probe trial, without a reward
            return 70 if self.position[1] < 0 else 35  # ahead of the start, behind it

Every upper-case name of the class is a setting, its unit beside it. trial_ended(), trial_aborted()
and reward_ms() are the task; any other method can be overridden too. FallingHallwayExperiment is for
a maze with open edges. An experiment need not use this module: the backend loads any class with the
methods initialize, get_state and terminate.

While a session runs, the operator can step in from the control window: give water, put the player back
to the start, hold it, and use what the class offers besides (docs/operator-console.md):

        OPERATOR_SETTINGS = {'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}  # counts from the next trial
        OPERATOR_ACTIONS = {'start_probes': 'Five trials without water'}      # a method of the class

An edit of an experiment file, and of a file in experiments/ that it imports, counts the next time its
scene is opened, an edit of this module after a restart of three-maze; until then the log warns whenever
a scene is opened. All experiments share the classes of this module, so set nothing in them from a file:
it is put back before the next experiment, and the operator is warned.

What happens with a sample:
1. The Teensy's line becomes a speed and a turn, which the scene window gets as 'serial_data'.
2. The window moves the player and answers with its position. The window owns the position.
3. process_position_update writes the data row. At the end of a trial it also gives the reward and
   sends the player back to the start.

Positions are [x, z, height, heading], in the scene's units and rad. With a heading of 0 the player looks
along -z, so z is negative ahead of 0; the log and TRIAL_END_Y call this axis Y. Every trial begins at START.

A data file has no header and one row per sample, its columns separated by tabs: x, -z, heading, the
sample's raw x and y (counts), lick signal and device time (us), and SCENE_NAME. Each return to the
start adds a row with that position.

Log lines carry the name of the experiment file. Comments and documents that cite lines of
hallway01_, hallway02_ or hallway04_experiment.py mean the files at commit 4310070, when each of them
held its own copy of this code.
"""

import asyncio
import logging
import math
import os
from datetime import datetime
from types import MappingProxyType
from typing import Any, Dict, Optional

import numpy as np

from backend.src.operator_console import VALVE_MAY_BE_OPEN, Refused

# Lines of the device that are not samples
SKIP_PATTERNS = (
    '[CMD]', '[CONFIG]', '[INFO]', '[START]', '[RUNNING]', '[STOP]',
    'Time(us)', 'Data Header', 'Data Start', '---', '==='
)

MANUAL_REWARD_GAP_S = 0.5  # from the start of a reward that the operator gives to that of the next


class HallwayExperiment:
    """A hallway with a reward at both ends; the player keeps a fixed height."""

    # Task
    MAZE = None                    # the name of its maze in public/mazes, in quotes: the control
                                   # window finds it in the text of the file (electron/experiments.cjs)
    SCENE_NAME = None              # last column of the data file; None: the experiment's id
    START = (0.0, 0.0)             # scene units, x and z of the place where every trial begins
    START_HEADING = 0.0            # rad, to the left; with 0 the player looks along -z there
    TRIAL_END_Y = 70.0             # scene units ahead of z = 0 and behind it
    WATER_DURATION_MS = 70         # ms
    MAX_REWARD_MS = 1000           # ms; for more the valve stays closed: 70000 is a slip, not a wish
    WATER_VOLTAGE = 5.0            # V

    # What the operator is offered besides the steps that every experiment has. An experiment writes dictionaries of
    # its own into its class: these two belong to all, so nothing can be put into them
    OPERATOR_SETTINGS = MappingProxyType({})  # setting -> (label, unit, lowest, highest value)
    OPERATOR_ACTIONS = MappingProxyType({})   # method without arguments -> label

    # Player
    PLAYER_RADIUS = 0.5            # scene units
    PLAYER_HEIGHT = 2.0            # scene units; where it is put at the start of a trial

    # Motion: the counts of one sample become a speed and a turn
    ENCODER_TO_CM = 0.0349         # scene units per count
    YAW_PER_COUNT = 0.05           # rad
    DT = 1.0 / 20.0                # s, between two samples
    MAX_LINEAR_VELOCITY = 100.0    # scene units per s, along each axis

    # Rig
    PORT = 'COM3'
    BAUD_RATE = 115200             # baud
    INIT_LINE = "10000,50,10,1\n"  # starts the Teensy's stream
    DAQ_DEVICE = 'Dev1'
    DAQ_CHANNEL = 'ao0'            # the valve
    # Every PC has this one. Where the data are to lie on this PC somebody chooses in the control window, beside Data.
    # The tests put a folder that is nobody's in its place
    DATA_DIR = os.environ.get('THREEMAZE_DATA_DIR') or os.path.join(os.path.expanduser('~'), 'three-maze-data')

    # What the config of experiment_register can set. The scene window sends none of it, only the settings with which
    # the operator wants to begin (operator_begin_with)
    CONFIG_KEYS = {
        'trialEndY': 'TRIAL_END_Y',
        'playerRadius': 'PLAYER_RADIUS',
        'playerHeight': 'PLAYER_HEIGHT',
        'maxVelocity': 'MAX_LINEAR_VELOCITY',
        'waterVoltage': 'WATER_VOLTAGE',
        'waterDurationMs': 'WATER_DURATION_MS',
        'port': 'PORT',
        'baudRate': 'BAUD_RATE',
        'daqDevice': 'DAQ_DEVICE',
        'daqChannel': 'DAQ_CHANNEL',
    }

    is_falling = False  # a FallingHallwayExperiment follows this

    # --- The task ----------------------------------------------------------------------------------

    def trial_ended(self) -> bool:
        """Whether the trial ends at self.position: reward, then back to the start.

        Any place will do, also one beside the start. At the start itself the next trial would end
        as it begins: a track that leads back there has to remember that the player was away.
        """
        return abs(self.position[1]) >= self.TRIAL_END_Y

    def trial_aborted(self) -> bool:
        """Whether the player goes back to the start without a reward. Asked before trial_ended().

        The trial goes on: self.trial_number and self.trial_start_time stay. A time limit has to set
        trial_start_time to now itself, or it aborts at every position from then on.
        """
        return False

    def reward_ms(self) -> float:
        """How long the valve opens for the trial that has just ended, number self.trial_number. With
        0 it stays closed and no reward is counted, with more than MAX_REWARD_MS it stays closed too.

        Neither the data file nor the log says how long that was: a task that draws it at random has
        to write it down itself, for example with self.log().
        """
        return self.WATER_DURATION_MS

    # --- Start -------------------------------------------------------------------------------------

    def __init__(self, experiment_id: str, config: Dict[str, Any], hardware_manager=None, event_callback=None):
        self.experiment_id = experiment_id
        self.config = config
        self.event_callback = event_callback  # sends an event to every scene window
        self.on_report = None  # set by the backend: takes what report() tells the operator

        self.serial_port = None
        self.serial_read_task = None
        self.daq_task = None
        self.no_valve = None        # why there is no DAQ task, in the driver's words
        self.data_file = None
        self.data_file_path = None  # the backend keeps the window's frame-rate reports beside this file

        self.is_active = False
        self._has_ended = False     # also if that was before it was active
        self.start_time = None
        self.trial_start_time = None
        self.trial_number = 0       # of the last trial that ended
        self.current_trial = 1      # of the one that runs
        self.num_rewards = 0
        self._owed_reset = None     # why the player has to go back to the start, if that has not worked yet
        self._begins_with = {}      # setting -> its value for the first trial, if the operator has chosen one
        self.position = self._start_position()
        self._began_at = self.position.copy()  # the trial that runs; a task may have moved START since then

        self.last_sensor_data = None        # the newest sample; its counts go into the data row
        self._last_logged_timestamp = None  # device time of the last row, so that no sample gets two
        self._serial_seq = 0
        # The heading that the speeds use. It includes the newest sample; self.position is one behind
        self.realtime_theta = 0.0

        # What the operator does
        self.frozen_by_operator = False  # the samples do not move the player
        self.waiting_settings = {}  # setting -> its value from the next trial on
        self.manual_rewards = 0     # not in num_rewards
        self.water_ms = 0           # all pulses added up, without one that the session's end cuts short
        self._teleports = {}        # a future for each request that waits for the next position -> until when
        self._open_pulses = 0
        self._may_be_open = False   # the valve; also after a pulse that could not close it
        self._daq_closed = False    # at the end of the session. A pulse that goes on then does nothing to the valve
        self._manual_reward_at = -math.inf
        self._manual_pulse_over = asyncio.Event()
        self._manual_pulse_over.set()

    @property
    def start_height(self) -> float:
        """The player's height at the start of a trial."""
        return self.PLAYER_HEIGHT

    def _start_position(self) -> np.ndarray:
        """The player's position at the start of a trial, by START and START_HEADING as they are now."""
        try:
            position = np.array([*self.START, self.start_height, self.START_HEADING], dtype=float)
            if position.shape == (4,) and np.isfinite(position).all() and abs(position[3]) <= 2 * math.pi:
                return position
        except (TypeError, ValueError):
            pass
        raise ValueError("START has to be x and z in cm, such as (0, 30), and START_HEADING an angle in radians, "
                         f"such as 1.5708 for 90 degrees to the left, not {self.START!r} and {self.START_HEADING!r}")

    def _go_to_start(self):
        """Put the player where the next trial begins: the data row, the speeds and what the window is told follow."""
        self.position = self._start_position()
        self.realtime_theta = float(self.position[3])
        if type(self).trial_ended is HallwayExperiment.trial_ended and self.trial_ended():
            raise ValueError("Every trial would end where it begins, with water each time: START is at "
                             f"z = {self.position[1]:g}, and a trial ends beyond {-self.TRIAL_END_Y:g} and "
                             f"{self.TRIAL_END_Y:g} (TRIAL_END_Y)")

    def _placed(self) -> Dict[str, Any]:
        """What tells the window to put its player where self.position says."""
        x, z, height, heading = self.position.tolist()
        return {'action': 'set', 'x': x, 'y': height, 'z': z, 'theta': heading, 'velocity': [0.0, 0.0, 0.0, 0.0]}

    def log(self, message: str, level: int = logging.INFO):
        """Write to the log under the experiment file's name. The operator sees warnings and errors too."""
        logging.getLogger(type(self).__module__).log(level, f"[{self.experiment_id}] {message}")
        if level >= logging.WARNING:
            self.report('warning', text=message)

    def report(self, kind: str, **data):
        """Tell the operator what happens. Nothing in the session depends on it."""
        if self.on_report:
            self.on_report(kind, data)

    async def initialize(self, config: Dict[str, Any]) -> Dict[str, Any]:
        """Open the serial port, the DAQ task and the data file, and return the first state."""
        self.log("========== INITIALIZE START ==========")
        for key, setting in self.CONFIG_KEYS.items():
            if key in config:
                setattr(self, setting, config[key])
        self.operator_begin_with(self._begins_with)

        self._go_to_start()
        self._began_at = self.position.copy()
        x, z, _, heading = self.position
        if x or z or heading:
            self.log(f"Trials begin at x {x:g}, z {z:g}, heading {heading:g}")
            if self.event_callback:  # before the first samples: the window's player stands at 0, 0 until it is told
                await self.event_callback('position_confirm', self._placed())
                await asyncio.sleep(0)  # it goes out now. To open the port can take long, and nothing goes out then
                if self._has_ended:  # just now, by the operator
                    return self.get_state()

        await self._open_serial()
        self._open_daq()
        # A disk can take seconds to wake up, and nothing goes out while the file is opened. A look at its folder in a
        # thread wakes it as well, and leaves the time to tell whether there is a valve
        look = asyncio.get_running_loop().run_in_executor(None, os.path.isdir, str(self.DATA_DIR))
        if not look.done():  # a timer more would change the order of what is due at the same moment
            await asyncio.wait([look], timeout=0.3)
        self._open_data_file()

        self.is_active = True
        self.start_time = datetime.now()
        self.trial_start_time = datetime.now()

        self.log("Initialization complete")
        self.log(f"Trial end at Y = ±{self.TRIAL_END_Y}")
        for note in self.setup_notes():
            self.log(note)
        self.log("========== INITIALIZE COMPLETE ==========")
        return self.get_state()

    def setup_notes(self):
        """What the log says about the setup at the end of the initialization."""
        return [f"Using conversion factor: {self.ENCODER_TO_CM}",
                f"Player height fixed at: {self.PLAYER_HEIGHT}m"]

    # The next two are the only places that reach the rig. A rehearsal has stand-ins in front of them, and as
    # long as one is running they refuse (rehearsal.py)

    def _new_port(self):
        from backend.src.rehearsal import keep_off
        keep_off()
        import serial

        port = serial.Serial(
            port=self.PORT,
            baudrate=self.BAUD_RATE,
            timeout=0.001,
            write_timeout=1.0
        )
        self.log(f"Serial port opened: {self.PORT} @ {self.BAUD_RATE} baud")
        return port

    def _new_daq_task(self):
        from backend.src.rehearsal import keep_off
        keep_off()
        import nidaqmx
        from nidaqmx.constants import SampleTimingType, VoltageUnits

        task = nidaqmx.Task()
        task.ao_channels.add_ao_voltage_chan(
            f"{self.DAQ_DEVICE}/{self.DAQ_CHANNEL}",
            min_val=0.0,
            max_val=5.0,
            units=VoltageUnits.VOLTS
        )
        task.timing.samp_timing_type = SampleTimingType.ON_DEMAND
        self.log(f"Persistent DAQ task created: {self.DAQ_DEVICE}/{self.DAQ_CHANNEL}")
        return task

    async def _open_serial(self):
        try:
            self.serial_port = self._new_port()

            await asyncio.sleep(2.0)  # the Teensy needs this long before it takes a line
            self.serial_port.write(self.INIT_LINE.encode('utf-8'))
            self.log(f"Initialization string sent: {self.INIT_LINE.strip()}")

            self.serial_read_task = asyncio.create_task(self._serial_read_loop())
            await asyncio.sleep(0.5)

        except Exception as e:
            self.log(f"Failed to initialize serial port: {e}", logging.ERROR)
            raise

    def _open_daq(self):
        """One DAQ task for the whole session. Without a DAQ the experiment runs without rewards."""
        try:
            self.daq_task = self._new_daq_task()
            self.log(f"Water delivery: {self.WATER_VOLTAGE}V, {self.WATER_DURATION_MS}ms")

        except Exception as e:
            self.daq_task, self.no_valve = None, str(e) or type(e).__name__  # without a reason nobody would know of it
            self.log(f"DAQ not available: {self.no_valve}", logging.WARNING)

    def _open_data_file(self):
        try:
            os.makedirs(self.DATA_DIR, exist_ok=True)
            timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            self.data_file_path = f"{self.DATA_DIR}\\{self.experiment_id}-{timestamp}.txt"
            self.data_file = open(self.data_file_path, 'w')
            self.log(f"Data file opened: {self.data_file_path}")

        except Exception as e:
            self.log(f"Failed to open data files: {e}", logging.ERROR)
            self.data_file_path = None  # nobody is to look for it, or to write something beside it
            if self.serial_port:
                self.serial_port.close()
            if self.daq_task:
                self.daq_task.close()
            raise

    # --- Samples: device -> scene window -----------------------------------------------------------

    async def _serial_read_loop(self):
        """Read the port and send every sample on.

        One line per turn, on purpose: the window keeps only the newest sample of a frame, so of a
        backlog sent in one burst it would lose all samples but the last.
        """
        self.log("Serial read loop started (event-driven mode)")

        while self.serial_port and self.serial_port.is_open:
            try:
                if self.serial_port.in_waiting > 0:
                    line = self.serial_port.readline().decode('utf-8').strip()
                    sample = self._parse_serial_line(line) if line else None
                    if sample:
                        await self._send_sample(sample)
            except Exception as e:
                self.log(f"Serial read error: {e}", logging.ERROR)

            await asyncio.sleep(0.001)

    def _parse_serial_line(self, line: str) -> Optional[Dict[str, Any]]:
        """A sample, or None for any other line. The 13 fields of a sample:
        timestamp,left_dx,left_dy,left_dt,right_dx,right_dy,right_dt,x,y,theta,water,direction,frameCount
        """
        try:
            if any(pattern in line for pattern in SKIP_PATTERNS):
                return None
            if not line or not line[0].isdigit():
                return None
            values = line.split(',')
            if len(values) < 13:
                return None
            return {
                'timestamp': values[0],
                'leftSensor': {'dx': float(values[1]), 'dy': float(values[2]), 'dt': float(values[3])},
                'rightSensor': {'dx': float(values[4]), 'dy': float(values[5]), 'dt': float(values[6])},
                'x': float(values[7]),
                'y': float(values[8]),
                'theta': float(values[9]),
                'water': int(values[10]),
                'direction': float(values[11]),
                'frameCount': int(values[12])
            }
        except (ValueError, IndexError) as e:
            self.log(f"Failed to parse line: {line} - {e}", logging.DEBUG)
            return None

    async def _send_sample(self, sample: Dict[str, Any]):
        """Send a sample to the scene window as a velocity and a turn."""
        self._serial_seq += 1
        self.last_sensor_data = sample
        if self.frozen_by_operator:  # turns of the ball are not caught up on later either
            motion = {'velocity': {'x': 0.0, 'y': None, 'z': 0.0}, 'deltaTheta': 0.0}
        else:
            self.realtime_theta += sample['theta'] * self.YAW_PER_COUNT  # first: the speed uses it
            motion = self._motion(sample)
        if not self.event_callback:
            return
        try:
            if self._serial_seq <= 5:
                vel = motion['velocity']
                self.log(f"Sending serial_data seq={self._serial_seq}: "
                         f"vel={{x:{vel['x']:.4f}, z:{vel['z']:.4f}}}, theta={self.realtime_theta:.4f}")
            await self.event_callback('serial_data', {
                'seq': self._serial_seq,
                'velocity': motion['velocity'],
                'deltaTheta': motion['deltaTheta'],
                'timestamp': sample['timestamp'],
                'water': sample['water'],
                'frameCount': sample['frameCount']
            })
        except Exception as e:
            self.log(f"Error in event callback: {e}", logging.ERROR)

    def _motion(self, sample: Dict[str, Any]) -> Dict[str, Any]:
        """The sample as a velocity in the scene, at the heading it leads to, and a turn."""
        limit = self.MAX_LINEAR_VELOCITY
        vx = np.clip(sample['x'] * self.ENCODER_TO_CM / self.DT, -limit, limit)
        vy = np.clip(sample['y'] * self.ENCODER_TO_CM / self.DT, -limit, limit)
        theta = self.realtime_theta
        return {
            'velocity': {
                'x': -vx * np.cos(theta) - vy * np.sin(theta),
                'y': None,  # the window's physics decides the height
                'z': vx * np.sin(theta) - vy * np.cos(theta)
            },
            'deltaTheta': sample['theta'] * self.YAW_PER_COUNT
        }

    # --- Positions: scene window -> data rows, trials, rewards -------------------------------------

    async def process_position_update(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Take the window's position after a sample; the reply moves the player if its action is 'set'."""
        if not self.is_active:
            return {'action': 'update', **data}

        self.position[0] = data.get('x', 0)
        self.position[1] = data.get('z', 0)
        self.position[2] = data.get('y', 0)  # the scene's y is the height
        self.position[3] = data.get('theta', 0)

        aborted = self.trial_aborted()
        trial_end = self.trial_ended()
        if trial_end:
            self.log(f"Trial end detected (Y={self.position[1]:.2f})")

        # One row per sample, with the position before a reset; the reward comes after the row
        if self.last_sensor_data:
            timestamp = self.last_sensor_data['timestamp']
            if timestamp != self._last_logged_timestamp:
                self._log_data()
                if trial_end and not self._owed_reset:
                    try:
                        await self._handle_trial_end()
                    finally:
                        self._owed_reset = 'trial'  # also if this fails after the water has come
                self._last_logged_timestamp = timestamp

        now = asyncio.get_running_loop().time()  # also those that came during the reward, but none that is over
        teleports = [request for request, until in self._teleports.items() if now < until]
        self._teleports.clear()
        if not (aborted or trial_end or teleports or self._owed_reset):
            return {'action': 'update', **data}

        cause = self._owed_reset or (
            'trial' if trial_end else 'operator' if not aborted else 'fall' if self.is_falling else 'abort')
        # Until it has worked. If something fails before that, for example because the disk is full, the player stays
        # where the trial has ended, and every sample there would end it again and open the valve
        self._owed_reset = cause
        if self.data_file:
            self.data_file.flush()
        self._apply_settings()  # first, as one of them can say where trials begin
        self._reset_player()
        self._began_at = self.position.copy()
        if self.last_sensor_data:
            self._log_data()  # the start of the next trial
            self._last_logged_timestamp = None
        self.report('reset', cause=cause)
        self.current_trial = self.trial_number + 1
        for request in teleports:
            request.set_result(None)
        self._owed_reset = None
        return self._placed()

    async def _handle_trial_end(self):
        """Count the trial and give the reward."""
        self.trial_number += 1
        trial_time = (datetime.now() - self.trial_start_time).total_seconds()
        self.log(f"Trial {self.trial_number} completed at Y={self.position[1]:.2f}")

        delivered = await self._deliver_water()
        if delivered:
            self.log(f"Reward #{self.num_rewards} delivered! Trial time: {trial_time:.2f} seconds")
        elif delivered is None:
            self.log(f"No reward for this trial. Trial time: {trial_time:.2f} seconds")
        else:
            self.log("Water delivery failed", logging.WARNING)
        self.report('trial_end', durationS=trial_time, rewarded=bool(delivered))

        self.trial_start_time = datetime.now()

    def _apply_settings(self):
        """What the operator has set counts for the next trial."""
        if self.current_trial == self.trial_number + 1:
            return  # the same trial goes on, as it was not counted, and no trial has two values of a setting
        waiting, self.waiting_settings = self.waiting_settings, {}
        for name, value in waiting.items():
            try:
                setattr(self, name, value)
                self.log(f"{name} is {value} from trial {self.trial_number + 1} on")
            except Exception as e:  # a property can refuse it; the player goes back to the start all the same
                self.log(f"{name} cannot be {value}, so it stays as it is: {e}", logging.ERROR)

    async def _deliver_water(self) -> Optional[bool]:
        """Open the valve for reward_ms(); None if that is 0, False if it did not work."""
        if not self.daq_task:
            self.log("DAQ not available for water delivery", logging.WARNING)
            return False
        try:
            duration_ms = self.reward_ms()  # before the valve opens: this can fail
            if not duration_ms > 0:
                return None
            if duration_ms > self.MAX_REWARD_MS:
                raise ValueError(f"reward_ms() gives {duration_ms} ms, more than MAX_REWARD_MS, "
                                 f"{self.MAX_REWARD_MS} ms. The valve stays closed")
            while not self._manual_pulse_over.is_set():
                await self._manual_pulse_over.wait()  # the animal gets both, one after the other
            await self._open_valve(duration_ms)
            self.num_rewards += 1
            self.report('reward', n=self.num_rewards, ms=duration_ms, manual=False)
            return True
        except Exception as e:
            self.log(f"Water delivery error: {e}", logging.ERROR)
            return False

    async def _open_valve(self, duration_ms: float):
        """Give a pulse of water. Nothing else opens the valve."""
        self._may_be_open = True
        try:
            self.daq_task.write([self.WATER_VOLTAGE], auto_start=True)
            self._open_pulses += 1
            try:
                await asyncio.sleep(duration_ms / 1000.0)
                self.water_ms += duration_ms
            finally:
                # Always return to 0V, even if the pulse is cancelled or interrupted,
                # so the valve can never be left open
                self._open_pulses -= 1
                self._close_valve()
        except Exception:
            self._close_valve()  # the card reports an error, which does not say that the valve is closed
            raise

    def _close_valve(self):
        try:
            self.daq_task.write([0.0], auto_start=True)
            self._may_be_open = False
        except Exception:
            if self._may_be_open and not self._daq_closed:
                words = "The valve could not be closed: it may still be open!"
                # Not by log() alone, of which an experiment may have its own. The operator gets the same words once
                self.report('warning', text=words, code=VALVE_MAY_BE_OPEN)
                self.log(words, logging.ERROR)
            raise

    def _reset_player(self):
        self.log("Resetting player to start position")
        self._go_to_start()

    def _log_data(self):
        """Write a data row; the module's docstring names the columns."""
        if self.data_file and self.last_sensor_data:
            sample = self.last_sensor_data
            self.data_file.write(
                f"{self.position[0]:.3f}\t{-self.position[1]:.3f}\t{self.position[3]:.3f}\t"
                f"{sample['x']}\t{sample['y']}\t{sample['water']}\t{sample['timestamp']}\t"
                f"{self.SCENE_NAME or self.experiment_id}\n"
            )

    # --- What the operator does --------------------------------------------------------------------
    #
    # The backend calls these while the session runs, for a step that came from the control window
    # (docs/operator-console.md). Refused says in words why a step is not done

    async def operator_reward(self, ms: Optional[float] = None) -> Dict[str, Any]:
        """Give a pulse as long as WATER_DURATION_MS, or ms. The task does not count it."""
        now = asyncio.get_running_loop().time()
        duration_ms = self.WATER_DURATION_MS if ms is None else ms
        if not self.daq_task:
            raise Refused(f"There is no valve: {self.no_valve or 'the experiment has opened none'}")
        if self._open_pulses:
            raise Refused("The valve is open already")
        if now - self._manual_reward_at < MANUAL_REWARD_GAP_S:
            raise Refused("At most two rewards a second")
        if not 0 < duration_ms <= self.MAX_REWARD_MS:
            raise Refused(f"A reward lasts more than 0 and at most {self.MAX_REWARD_MS} ms, not {duration_ms}")
        self._manual_reward_at = now
        self._manual_pulse_over.clear()
        try:
            await self._open_valve(duration_ms)
        finally:
            self._manual_pulse_over.set()
        self.manual_rewards += 1
        self.report('reward', n=self.manual_rewards, ms=duration_ms, manual=True)
        return {'ms': duration_ms, 'n': self.manual_rewards}

    async def operator_teleport(self):
        """Put the player back to the start as after an aborted trial. The window's next position does
        it, or the reset that is due anyway."""
        loop = asyncio.get_running_loop()
        request, patience = loop.create_future(), self.MAX_REWARD_MS / 1000 + 1  # s; positions wait during a reward
        self._teleports[request] = loop.time() + patience
        try:
            await asyncio.wait([request], timeout=patience)
        finally:
            self._teleports.pop(request, None)
        if not request.done():  # a position can still have come in the last moment
            raise Refused(f"No position came from the stimulus window for {patience:g} s, so the animal stays "
                          "where it is")

    def operator_freeze(self, on: bool):
        """Hold the player where it is, or let it go. The samples go on, and each has its row."""
        self.frozen_by_operator = on

    def operator_begin_with(self, values: Dict[str, float]):
        """Begin with these values of OPERATOR_SETTINGS, which the operator has chosen. They count also if the experiment
        sets them itself as it begins: so this is called before that, in the middle of it, and after it."""
        self._begins_with = values
        for name, value in values.items():
            if getattr(self, name) != value:
                setattr(self, name, value)
                self.log(f"{name} is {value} from trial 1 on")

    def operator_set(self, name: str, value: float) -> Dict[str, Any]:
        """Change one of OPERATOR_SETTINGS from the next trial on."""
        if value == getattr(self, name):
            self.waiting_settings.pop(name, None)  # it stays as it is
        else:
            self.waiting_settings[name] = value
        return {'fromTrial': self.current_trial + 1}

    # --- State and end -----------------------------------------------------------------------------

    def counts(self):
        """What a session counts: (label in the printed summary, key in the messages, value)."""
        return [("Total Trials", 'trialNumber', self.trial_number),
                ("Total Rewards", 'numRewards', self.num_rewards)]

    def get_state(self) -> Dict[str, Any]:
        """The state in the reply to experiment_register."""
        return {
            'player': {
                'position': self.position.tolist(),
                'velocity': [0.0, 0.0, 0.0, 0.0]
            },
            'experiment': {
                **{key: value for _, key, value in self.counts()},
                'isActive': self.is_active,
                'elapsedTime': self._get_elapsed_time()
            },
            'serial_connected': self.serial_port is not None and self.serial_port.is_open,
            'serial_port': self.serial_port.port if self.serial_port else None,
            'state': 'running' if self.is_active else 'stopped'
        }

    def _get_elapsed_time(self) -> float:
        return (datetime.now() - self.start_time).total_seconds() if self.start_time else 0.0

    async def terminate(self) -> Dict[str, Any]:
        """Close the hardware and the data file, print the summary and return it."""
        self.log("========== STARTING CLEANUP ==========")
        self.log(f"Total trials: {self.trial_number}")
        self.log(f"Total rewards: {self.num_rewards}")
        await self._close_hardware()
        elapsed = self._get_elapsed_time()
        self.log(f"Total duration: {elapsed:.1f} seconds")
        self.log("========== CLEANUP COMPLETE ==========")
        return self._summarize(elapsed)

    async def _close_hardware(self):
        self._has_ended = True
        # The valve first: closing a port can hang, and a pulse that is running would then never end.
        # The output keeps its last value; once the task is closed, no reward can open the valve again
        try:
            if self.daq_task:
                try:
                    self._close_valve()
                except Exception:
                    pass
                self.daq_task.close()
                self._daq_closed = True
                self.log("DAQ task closed")
        except Exception as e:
            self.log(f"Error closing DAQ: {e}", logging.ERROR)

        try:
            if self.serial_port and self.serial_port.is_open:
                if self.serial_read_task:
                    self.serial_read_task.cancel()
                    try:
                        await self.serial_read_task
                    except asyncio.CancelledError:
                        pass
                self.serial_port.close()
                self.log("Serial port closed")
        except Exception as e:
            self.log(f"Error closing serial port: {e}", logging.ERROR)

        try:
            if self.data_file:
                self.data_file.close()
                self.log(f"Data file closed: {self.data_file_path}")
        except Exception as e:
            self.log(f"Error closing data file: {e}", logging.ERROR)

    def _summarize(self, elapsed: float) -> Dict[str, Any]:
        rows = [(label, value) for label, _, value in self.counts()]
        rows.append(("Duration", f"{elapsed:.1f} seconds"))
        if elapsed > 0:
            rows.append(("Reward Rate", f"{self.num_rewards / elapsed * 60:.2f} rewards/min"))
        print("\n" + "=" * 50, flush=True)
        print("EXPERIMENT SUMMARY", flush=True)
        print("=" * 50, flush=True)
        for label, value in rows:
            print(f"  {label + ':':<16}{value}", flush=True)
        print("=" * 50 + "\n", flush=True)

        self.is_active = False
        return {
            **{key: value for _, key, value in self.counts()},
            'elapsedTime': elapsed,
            'rewardRate': self.num_rewards / elapsed if elapsed > 0 else 0
        }


class FallingHallwayExperiment(HallwayExperiment):
    """A hallway with open edges, where the window's physics lets the player fall.

    A player below the floor no longer moves; after FALL_RESET_TIME it goes back to the start.
    """

    FALL_RESET_TIME = 5000         # ms

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fall_count = 0
        self.fall_start_time = None

    @property
    def is_falling(self) -> bool:
        return self.fall_start_time is not None

    @property
    def start_height(self) -> float:
        return self.PLAYER_RADIUS  # on the floor

    def setup_notes(self):
        return [f"Using Vue conversion factor: {self.ENCODER_TO_CM}"]

    def trial_aborted(self) -> bool:
        """Follow falls; true when one has lasted FALL_RESET_TIME."""
        # A player on the floor jitters between about 0.35 and 0.45 with a radius of 0.5
        height = self.position[2]
        if height < self.PLAYER_RADIUS * 0.4 and not self.is_falling:
            self.fall_start_time = datetime.now()
            self.fall_count += 1
            self.log(f"Fall detected! Total falls: {self.fall_count}")
            self.report('fall')
        elif height >= self.PLAYER_RADIUS * 0.5 and self.is_falling:
            self.fall_start_time = None
            self.log(f"Fall recovered (height: {height:.2f}m)")

        if not self.is_falling:
            return False
        duration = (datetime.now() - self.fall_start_time).total_seconds() * 1000
        if duration <= self.FALL_RESET_TIME:
            return False
        self.log(f"Fall timeout ({duration:.0f}ms) - resetting player")
        return True

    async def process_position_update(self, data: Dict[str, Any]) -> Dict[str, Any]:
        reply = await super().process_position_update(data)
        locked = self.is_active and self.is_falling
        if locked and self.data_file:
            self.data_file.flush()
        return {'action': reply.pop('action'), 'lockMovement': locked, **reply}

    def _motion(self, sample: Dict[str, Any]) -> Dict[str, Any]:
        if self.is_falling:
            return {'velocity': {'x': 0.0, 'y': None, 'z': 0.0}, 'deltaTheta': 0.0}
        return super()._motion(sample)

    def _reset_player(self):
        self._go_to_start()
        self.fall_start_time = None

    def counts(self):
        return [*super().counts(), ("Total Falls", 'fallCount', self.fall_count)]

    def get_state(self) -> Dict[str, Any]:
        state = super().get_state()
        elapsed = state['experiment'].pop('elapsedTime')
        state['experiment'].update(isFalling=self.is_falling, elapsedTime=elapsed)
        return state

    async def terminate(self) -> Dict[str, Any]:
        await self._close_hardware()
        return self._summarize(self._get_elapsed_time())
