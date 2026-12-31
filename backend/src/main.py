"""
Python Backend WebSocket Server
Entry point for the three-maze backend system

Handles:
- WebSocket communication with frontend
- The port of the serial monitor, a page of the control window (monitor_port.py)
- Experiment protocol execution
- What the control window sees of a session and does in it (operator_console.py)

Comments and documents that cite lines of this file mean the file at commit 4310070.
"""

import argparse
import asyncio
import functools
import inspect
import json
import logging
import sys
import time
from typing import Dict, Any, Optional, Set
import websockets
from websockets.exceptions import ConnectionClosed
import os
import socket
import threading

from backend.src import description, rehearsal, rig_choice
from backend.src.monitor_port import MonitorPort
from backend.src.operator_console import NO_PICTURE, OTHER_SETTINGS, OperatorConsole, Refused, give_to_class

# Configure basic logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[logging.StreamHandler(sys.stdout)]
)

logger = logging.getLogger(__name__)


def find_available_port(start_port: int = 8765, max_attempts: int = 10) -> Optional[int]:
    """
    Find an available port starting from start_port.

    Args:
        start_port: Port to start searching from
        max_attempts: Maximum number of ports to try

    Returns:
        Available port number, or None if no port found
    """
    for port in range(start_port, start_port + max_attempts):
        try:
            # Try to bind to the port
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(('localhost', port))
                # If successful, port is available
                return port
        except OSError:
            logger.debug(f"Port {port} is already in use, trying next...")
            continue

    return None


class BackendServer:
    """Main WebSocket server for frontend communication"""

    def __init__(self, host: str = "localhost", port: int = 8765):
        self.host = host
        self.port = port
        self.active_clients: Set[Any] = set()
        self.message_handlers: Dict[str, Any] = {}
        self.monitor_ports: Dict[Any, MonitorPort] = {}  # The connection of a serial monitor -> its port
        self.active_experiment = None  # Active Python experiment instance
        self._experiment_window = None  # The window that asked for it, whose leaving ends it
        self._shutting_down = False  # Set once Electron asks the backend to shut down
        self._sent_seq = 0  # Number (seq) of the newest sample that went to a window
        self._late_samples = ()  # Numbers of those whose positions are from before the last reset
        self._release_lock = asyncio.Lock()  # Serializes cleanup between disconnect and shutdown
        self._lost_pictures: Dict[Any, float] = {}  # Window that has lost its picture -> since when
        self._last_renderer_kinds = None  # Renderer warning kinds last written to the log
        self._failed_sidecar = None  # Renderer sidecar that could not be written (reported once)

        # Event-driven serial data queue (one queue per client)
        self.client_queues: Dict[Any, asyncio.Queue] = {}

        # Electron gives the token to the backend and to the control window, new at every start: any web page
        # on this PC can connect, and an observer can open the valve
        self.console = OperatorConsole(os.environ.get("THREEMAZE_OPERATOR_TOKEN"),
                                       to_windows=lambda *event: self._push(self.client_queues, *event),
                                       end_session=lambda: self._release_session("the operator", "operator"))

        from backend.src.experiment_loader import ExperimentLoader
        self.experiment_loader = ExperimentLoader()

        # Register message handlers
        self._register_handlers()


    def _register_handlers(self):
        """Register WebSocket message type handlers"""
        self.message_handlers = {
            "ping": self._handle_ping,
            "connect": self._handle_connect,
            "disconnect": self._handle_disconnect,
            "serial_init": self._handle_serial_init,
            "serial_write": self._handle_serial_write,
            "serial_close": self._handle_serial_close,
            "experiment_start": self._handle_experiment_start,
            "experiment_stop": self._handle_experiment_stop,
            # Python experiment handlers
            "experiment_register": self._handle_experiment_register,
            "experiment_unregister": self._handle_experiment_unregister,
            "position_update": self._handle_position_update,
            # How the ball of a rehearsal rolls (rehearsal.py)
            "drive": self._handle_drive,
            "walker": self._handle_walker,
            # What the stimulus window reports of itself (frame-clock checks, a lost picture)
            "renderer_status": self._handle_renderer_status,
            # The control window (operator_console.py)
            "observe": self._handle_observe,
            "operator": self._handle_operator,
            "describe": self._handle_describe,
        }

    # A window that observes is no stimulus window: it can do nothing else to a session than the steps
    OBSERVER_MESSAGES = ("observe", "operator", "describe", "drive", "walker", "ping", "connect", "disconnect")

    async def _handle_ping(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle ping message"""
        return {
            "type": "pong",
            "timestamp": time.time() * 1000
        }

    async def _handle_connect(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle client connection"""
        logger.info(f"Client connected: {data.get('clientId', 'unknown')}")

        return {
            "type": "connected",
            "data": {
                "serverId": "python-backend",
                "version": "1.0.0",
                "blank": self.console.is_blank,  # as in the message 'display'
                "timestamp": time.time() * 1000
            }
        }

    async def _handle_disconnect(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle client disconnect"""
        logger.info(f"Client disconnect requested: {data.get('reason', 'unknown')}")
        return {
            "type": "disconnected",
            "data": {"acknowledged": True}
        }

    # A port of the serial monitor belongs to the connection that opens it, so these three also get that
    async def _handle_serial_init(self, window: Any, data: Dict[str, Any]) -> Dict[str, Any]:
        """Open a port for a window, in place of the one it may have open"""
        await self._close_monitor_port(window)
        try:
            self.monitor_ports[window] = await MonitorPort.open(
                data["port"], data["baudRate"], functools.partial(self._push, [window]))
        except Exception as e:
            logger.error(f"Cannot open a serial port: {e}")
            return {"type": "serial_error", "data": {"error": self._name_port_holder(str(e))}}
        return {"type": "serial_initialized", "data": {"port": data["port"]}}

    async def _handle_serial_write(self, window: Any, data: Dict[str, Any]) -> Dict[str, Any]:
        """Send a line to the device on the window's port"""
        port = self.monitor_ports.get(window)
        try:
            if port is None or not port.is_open:
                raise RuntimeError("No serial port is open")
            await port.write(data["line"])
        except Exception as e:
            return {"type": "serial_error", "data": {"error": str(e)}}
        return {"type": "serial_written", "data": {}}

    async def _handle_serial_close(self, window: Any, data: Dict[str, Any]) -> Dict[str, Any]:
        """Close the window's port"""
        await self._close_monitor_port(window)
        return {"type": "serial_closed", "data": {}}

    async def _close_monitor_port(self, window: Any):
        port = self.monitor_ports.pop(window, None)
        if port:
            await port.close()

    def _name_port_holder(self, error: str) -> str:
        """Add to an error who has the serial port open that it names, if it is three-maze itself"""
        experiment_port = getattr(getattr(self.active_experiment, "serial_port", None), "port", None)
        if experiment_port and f"'{experiment_port}'".lower() in error.lower():
            return f"{error}. The running experiment has this port open"
        for port in self.monitor_ports.values():
            if port.is_open and f"'{port.name}'".lower() in error.lower():
                return f"{error}. A Serial Monitor window has this port open: close it there first"
        return error

    async def _handle_experiment_start(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle experiment start"""
        experiment_id = data.get("experimentId", "unknown")
        logger.info(f"Experiment started: {experiment_id}")

        return {
            "type": "experiment_started",
            "data": {
                "experimentId": experiment_id,
                "sessionId": f"session_{int(time.time())}",
                "startTime": time.time() * 1000
            }
        }

    async def _handle_experiment_stop(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle experiment stop"""
        experiment_id = data.get("experimentId", "unknown")
        logger.info(f"Experiment stopped: {experiment_id}")

        # If Python experiment is active, terminate it. Take it out before awaiting terminate(),
        # so no other path (disconnect, shutdown) terminates it a second time
        experiment, self.active_experiment = self.active_experiment, None
        if experiment:
            try:
                summary = await self._terminate(experiment)
                logger.info(f"Python experiment terminated: {summary}")
            except Exception as e:
                logger.error(f"Error terminating Python experiment: {e}")

        return {
            "type": "experiment_stopped",
            "data": {
                "experimentId": experiment_id,
                "timestamp": time.time() * 1000
            }
        }

    async def _terminate(self, experiment: Any, ended_by: str = "window") -> Dict[str, Any]:
        """Terminate an experiment that has been taken out of active_experiment. ended_by is for the operator:
        'window', its stimulus window has left; or 'operator'"""
        self.console.ending(experiment, None if self._shutting_down else ended_by)
        try:
            summary = await experiment.terminate()
        except Exception as e:
            self._warn_of_changes()
            await self.console.ended(experiment, error=str(e))
            raise
        self._warn_of_changes()
        await self.console.ended(experiment, summary)
        return summary

    def _warn_of_changes(self):
        """Tell the operator if the experiment changes what all experiments share"""
        if words := self.experiment_loader.changes():
            logger.warning(words)
            self.console.warning(words)

    def _registration_failed(self, session: Any, error: str, **more) -> Dict[str, Any]:
        self.console.failed(session, error)
        return {"type": "experiment_error", "data": {"error": error, **more}}

    async def _handle_experiment_register(self, data: Dict[str, Any], window: Any = None) -> Dict[str, Any]:
        """
        Load an experiment from the experiments/ folder and start it. It opens its hardware itself and
        sends its data to the windows through event_callback. With rehearsal: true it gets stand-ins for the
        hardware instead (rehearsal.py). config: {settings: {name: value}} has other values than its file for those
        of its OPERATOR_SETTINGS with which the operator wants to begin, {rig: {name: value}} what is chosen for this PC
        in the place of its port, its folder and the output of its valve (rig_choice.py), and {animal: {id, ...}} which
        animal it is, by the fields of schema/subject-v1.schema.json. That is for the operator's console, and the
        experiment gets nothing of it. Without it the session is that of nobody in particular.
        """
        session = experiment = None  # of this registration
        try:
            filename = data.get("filename")
            config = data.get("config", {})

            if not filename:
                return {
                    "type": "experiment_error",
                    "data": {"error": "No experiment filename provided"}
                }

            if self._shutting_down:
                return {
                    "type": "experiment_error",
                    "data": {"error": "Backend is shutting down"}
                }

            # Nothing is guessed: a session that was taken for a rehearsal would give the mouse no water
            is_rehearsal = data.get("rehearsal", False)
            if not isinstance(is_rehearsal, bool):
                return {
                    "type": "experiment_error",
                    "data": {"error": f"rehearsal must be true or false, not {is_rehearsal!r}"}
                }

            # Check if another experiment is already active
            if self.active_experiment is not None:
                return {
                    "type": "experiment_error",
                    "data": {
                        "error": "A rehearsal is still running: close its window first"
                                 if isinstance(self.active_experiment, rehearsal.Rehearsal)
                                 else "Another experiment is already active",
                        "activeExperiment": getattr(self.active_experiment, 'experiment_id', 'unknown')
                    }
                }

            session = self.console.begin(filename, window, has_picture=window not in self._lost_pictures)
            self._late_samples = ()  # Every experiment numbers its samples from 1
            rig = rig_choice.checked(config.get("rig") if isinstance(config, dict) else None)

            if isinstance(config, dict) and config.get("animal") is not None:
                config = dict(config)
                self.console.is_with(self._check_animal(config.pop("animal"), is_rehearsal))

            # Loading the DAQ library takes about 0.2 s. An experiment opens the DAQ after it has started its
            # device, whose samples would be lost in such a pause
            if not is_rehearsal:
                try:
                    import nidaqmx.constants  # noqa: F401
                except Exception:
                    pass  # the experiment says that there is no DAQ

            logger.info(f"Loading experiment from file: {filename}")
            if rig:
                logger.info(f"Chosen for this PC in the place of what it says: {rig}")
            rehearsal.running = is_rehearsal

            try:
                if is_rehearsal:
                    ExperimentClass = rehearsal.load(self.experiment_loader, filename, rig)
                else:
                    ExperimentClass = self.experiment_loader.load_experiment(filename)
                    passed_by = rig_choice.hold(ExperimentClass, rig)
            except Exception as e:
                available = self.experiment_loader.get_available_experiments()
                if filename in available:
                    return self._registration_failed(session, self.experiment_loader.words_of(e))
                return self._registration_failed(session, f"Experiment file not found: {filename}",
                                                 available=available)

            settings = config.get("settings") if isinstance(config, dict) else None
            if settings:
                if not hasattr(ExperimentClass, "operator_begin_with"):  # it may open something as it is made
                    raise Refused(OTHER_SETTINGS.format(f"{filename} offers none: it does not build on "
                                                        "backend/src/hallway_base.py"))
                give_to_class(ExperimentClass, settings)

            # Use filename (without .py) as experiment_id
            experiment_id = filename.replace('.py', '')
            logger.info(f"Registering experiment: {experiment_id}")

            async def event_callback(event_type: str, data: dict):
                """Send an event of the experiment to every window"""
                if self.active_experiment is not experiment:
                    return  # It has ended. If a part of it goes on, that must not move the next one's animal
                if 'timestamp' not in data:
                    data['timestamp'] = time.time() * 1000
                self._push(self.client_queues, event_type, data)
                if event_type == 'serial_data':
                    self.console.sample(data)

            self.active_experiment = ExperimentClass(
                experiment_id=experiment_id,
                config=config,
                hardware_manager=None,  # self-contained experiments have this parameter
                event_callback=event_callback
            )
            self._experiment_window = window

            # Initialize experiment
            experiment = self.active_experiment
            self.console.loaded(experiment)
            if settings:
                self.console.begin_with(settings)
            leaving = window and asyncio.create_task(self._break_off(window, asyncio.current_task()))
            has_left = False
            try:
                await self.console.opening()
                if self.active_experiment is experiment:  # the operator may have ended it by now
                    initial_state = await experiment.initialize(config)
            except asyncio.CancelledError:
                has_left = True
            finally:
                if leaving:
                    leaving.cancel()  # from here on handle_client sees to it

            # Its window may have left, or a shutdown or stop may have released the experiment while it was
            # initializing. Terminate it (again): initialize() may have opened the DAQ task or the data file
            # after the first terminate() ran
            if has_left or self._shutting_down or self.active_experiment is not experiment:
                logger.warning(f"Experiment {experiment_id} was released while initializing; terminating it")
                if self.active_experiment is experiment:
                    self.active_experiment = None
                try:
                    await self._terminate(experiment)
                except Exception as e:
                    logger.error(f"Error terminating released experiment: {e}", exc_info=True)
                return {
                    "type": "experiment_error",
                    "data": {"error": "Experiment was stopped while it was loading"}
                }

            logger.info(f"Experiment initialized successfully: {experiment_id}")
            if settings:
                experiment.operator_begin_with(settings)  # it may have set them itself as it began
            self.console.running()
            self._warn_of_changes()
            for words in rig_choice.not_held(experiment, rig, passed_by) if not is_rehearsal else ():
                logger.warning(words)
                self.console.warning(words)
            if window in self._lost_pictures:  # there was no file yet to keep it in
                self._keep_picture("lost", self._lost_pictures[window])

            return {
                "type": "experiment_registered",
                "data": {
                    "experimentId": experiment_id,
                    "filename": filename,
                    "hardwareMode": "standalone",
                    "state": initial_state,
                    "timestamp": time.time() * 1000
                }
            }

        except (Exception, SystemExit) as e:  # a file can end the program as it runs
            logger.error(f"Error registering experiment: {e}", exc_info=True)
            # Cleanup if initialization failed. If the experiment has been released meanwhile, the active one
            # may be the next one already
            if experiment is not None and experiment is self.active_experiment:
                self.active_experiment = None
                try:
                    await experiment.terminate()
                except:
                    pass
            return self._registration_failed(session, self._name_port_holder(self.experiment_loader.words_of(e)))

    @staticmethod
    def _check_animal(animal: Any, is_rehearsal: bool) -> Dict[str, Any]:
        """What was said of the animal, if it can be used. Raises in words that have nothing of it: they are logged"""
        if is_rehearsal:
            raise Refused("A rehearsal has no animal, so none can be named for it")
        from threemaze.config.subject import check_subject  # by the library behind it that takes 0.2 s
        return check_subject(animal)

    @staticmethod
    async def _break_off(window: Any, loading: asyncio.Task):
        """Break off the loading of an experiment when its window leaves. handle_client waits for the loading and would
        learn of that only afterwards: never, if the experiment waits for a device that does not answer."""
        await window.wait_closed()
        loading.cancel()

    async def _handle_experiment_unregister(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle Python experiment unregistration"""
        # Take the experiment out before awaiting terminate(), so it is terminated only once
        experiment, self.active_experiment = self.active_experiment, None
        if experiment:
            try:
                summary = await self._terminate(experiment)
                experiment_id = experiment.experiment_id

                logger.info(f"Python experiment unregistered: {experiment_id}")

                return {
                    "type": "experiment_unregistered",
                    "data": {
                        "experimentId": experiment_id,
                        "summary": summary
                    }
                }
            except Exception as e:
                logger.error(f"Error unregistering experiment: {e}")
                return {
                    "type": "experiment_error",
                    "data": {"error": str(e)}
                }
        else:
            return {
                "type": "experiment_error",
                "data": {"error": "No active Python experiment"}
            }

    async def _handle_drive(self, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Roll the ball of a rehearsal as keys and mouse say. Only a refusal is answered"""
        return rehearsal.drive(self.active_experiment, data)

    async def _handle_walker(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Let the ball of a rehearsal roll by itself, or stop it"""
        answer = rehearsal.walk(self.active_experiment, data)
        self.console.has_changed()  # the status says who moves the animal
        return answer

    async def _handle_position_update(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Handle position update from frontend physics engine.

        A position answers a sample and carries its number (seq). After a reset (action='set') the
        window's late positions are ignored: those for samples that went out before the reset did.
        They are from the old place and could end another trial. They get no reply either, because
        the window would take it in place of the reset, which waits there for the next frame. An
        experiment that does not number its samples gets every position.
        """
        if self.active_experiment and hasattr(self.active_experiment, 'process_position_update'):
            if data.get('seq') in self._late_samples:
                self.console.position(data, is_late=True)
                return None
            self._late_samples = ()  # The window has applied the reset: no more of them will come

            # Pass position to experiment and get response position
            self.console.position(data)
            try:
                response_position = await self.active_experiment.process_position_update(data)
            except Exception:
                if self.console.is_ended_by_operator:
                    # The session ended while the trial's reward was given. Its window is still open and
                    # would show the animal an error
                    return None
                raise

            if response_position.get('action') == 'set':
                # What went out after the sample that this position answers; without a number, nothing
                self._late_samples = range(data.get('seq', self._sent_seq) + 1, self._sent_seq + 1)
                self.console.was_reset()

            return {
                "type": "position_confirm",
                "data": response_position
            }
        else:
            # No experiment active, echo back the position
            return {
                "type": "position_confirm",
                "data": {
                    "x": data.get("x", 0),
                    "y": data.get("y", 0),
                    "z": data.get("z", 0),
                    "theta": data.get("theta", 0)
                }
            }

    async def _handle_renderer_status(self, data: Dict[str, Any], window: Any = None) -> None:
        """Record renderer health reports (frame-clock checks). No reply is sent.

        The renderer reports every few seconds. Each report is appended to a sidecar of the
        experiment's data file (<data file>.renderer.jsonl), so the session keeps a record of the
        frame rate and hence of the VR gain; the log only shows changes in the warnings.

        With picture: 'lost' or 'shown' it says at once that it has lost its picture, or has drawn
        one again.
        """
        if "picture" in data:
            self._take_picture(data["picture"], window)
            data = {name: value for name, value in data.items() if name != "picture"}
            if not data:
                return None

        self.console.window_reports(data)
        kinds = data.get("kinds")
        if kinds != self._last_renderer_kinds:
            self._last_renderer_kinds = kinds
            log = logger.warning if data.get("level") == "warning" else logger.info
            log(f"[renderer] {data.get('message', '')} {json.dumps(data.get('details', {}))}")

        self._keep_report({"time": time.time(), **data})

        handler = getattr(self.active_experiment, "on_renderer_status", None)
        if handler:
            try:
                result = handler(data)
                if inspect.isawaitable(result):
                    await result
            except Exception as e:
                logger.error(f"Experiment failed to handle renderer status: {e}")
        return None

    def _keep_report(self, report: Dict[str, Any]):
        """Append a report of the stimulus window to the sidecar of the experiment's data file"""
        data_file_path = getattr(self.active_experiment, "data_file_path", None)
        if data_file_path:
            sidecar = os.path.splitext(data_file_path)[0] + ".renderer.jsonl"
            try:
                with open(sidecar, "a", encoding="utf-8") as f:
                    f.write(json.dumps(report) + "\n")
            except OSError as e:
                if sidecar != self._failed_sidecar:
                    self._failed_sidecar = sidecar
                    logger.error(f"Cannot write renderer status to {sidecar}: {e}")
                    self.console.warning(f"Cannot write to {sidecar}: {e}")

    def _take_picture(self, picture: Any, window: Any):
        """A window has lost its picture: its graphics context is gone, so the animal sees black, while
        positions, trials and water go on. Or it has drawn one again. It can say so before it asks for an
        experiment, and a window that shows none, such as one that was refused, can say so too"""
        if picture not in ("lost", "shown"):
            logger.warning(f"[renderer] A picture is 'lost' or 'shown', and not {picture!r:.40}")
            return
        is_lost, was_lost = picture == "lost", window in self._lost_pictures
        if is_lost and not was_lost:
            self._lost_pictures[window] = time.time()
        elif was_lost and not is_lost:
            del self._lost_pictures[window]
        else:
            return  # it has said so before
        if self.console.is_shown_in(window):
            self.console.picture(not is_lost)
            self._keep_picture(picture, time.time())

    def _keep_picture(self, picture: str, since: float):
        """Write it to the log and to the sidecar"""
        if picture == "lost":
            logger.warning(f"[renderer] {NO_PICTURE}")
        else:
            logger.info("[renderer] The stimulus has its picture back")
        self._keep_report({"time": since, "picture": picture})

    async def _handle_observe(self, window: Any, request_id: Any, data: Dict[str, Any]) -> Dict[str, Any]:
        """Let a window watch the session. It no longer counts as one that shows it, whatever its token."""
        self.active_clients.discard(window)
        self.client_queues.pop(window, None)  # serial_data_streamer now waits in vain
        response = self.console.observe(window, data, request_id)
        if window is self._experiment_window:
            await self._release_session("the end of its window")
        return response

    async def _handle_operator(self, window: Any, request_id: Any, sent_at: Any,
                               data: Dict[str, Any]) -> Dict[str, Any]:
        """Take a step of the operator. The console answers when it is done."""
        return self.console.operate(window, data, request_id, sent_at)

    async def _handle_describe(self, window: Any, request_id: Any, data: Dict[str, Any]) -> Dict[str, Any]:
        """Say what a start of an experiment would open and give (description.py). The console answers"""
        look = functools.partial(description.describe, self.experiment_loader)
        return self.console.describe(window, data, request_id, look)

    async def handle_message(self, websocket: Any, message: str):
        """Handle incoming message from client"""
        request_id = None
        try:
            data = json.loads(message)
            msg_type = data.get("type")
            request_id = data.get("requestId")

            logger.debug(f"Received message type: {msg_type}")

            if websocket in self.console.observers:
                await asyncio.sleep(0)  # However many messages it sends, the experiment gets its turns
                if msg_type not in self.OBSERVER_MESSAGES:
                    raise ValueError(f"A window that observes cannot send {msg_type}")

            if msg_type in self.message_handlers:
                handler = self.message_handlers[msg_type]
                if msg_type.startswith("serial_"):
                    handler = functools.partial(handler, websocket)
                elif msg_type in ("experiment_register", "renderer_status"):
                    handler = functools.partial(handler, window=websocket)
                elif msg_type in ("observe", "describe"):
                    handler = functools.partial(handler, websocket, request_id)
                elif msg_type == "operator":
                    handler = functools.partial(handler, websocket, request_id, data.get("timestamp"))
                response = await handler(data.get("data", {}))

                # Handler may return None to indicate no response needed (e.g., filtered stale data)
                if response is None:
                    return

                # Add request ID if present
                if request_id:
                    response["requestId"] = request_id

                # Add timestamp
                response["timestamp"] = time.time() * 1000

                await websocket.send(json.dumps(response))
            else:
                logger.warning(f"Unknown message type: {msg_type}")
                await websocket.send(json.dumps({
                    "type": "error",
                    "data": {
                        "code": "UNKNOWN_MESSAGE_TYPE",
                        "message": f"Unknown message type: {msg_type}"
                    },
                    "requestId": request_id,
                    "timestamp": time.time() * 1000
                }))

        except json.JSONDecodeError as e:
            logger.error(f"Invalid JSON: {e}")
            await websocket.send(json.dumps({
                "type": "error",
                "data": {
                    "code": "INVALID_JSON",
                    "message": "Failed to parse JSON"
                },
                "timestamp": time.time() * 1000
            }))

        except ConnectionClosed:
            raise  # nobody is left to answer; handle_client ends this client's session

        except Exception as e:
            logger.error(f"Error handling message: {e}")
            if websocket not in self.console.observers:
                self.console.warning(f"Error in the backend: {e}")
            await websocket.send(json.dumps({
                "type": "error",
                "data": {
                    "code": "INTERNAL_ERROR",
                    "message": str(e)
                },
                # Echo the request ID so request() callers fail fast instead of timing out
                "requestId": request_id,
                "timestamp": time.time() * 1000
            }))

    def _push(self, windows, event_type: str, data: Dict[str, Any]):
        """Put an event into the queues of windows"""
        message = {"type": event_type, "data": data, "timestamp": time.time() * 1000}
        for window in windows:
            if window in self.client_queues:  # else it has just left
                try:
                    self.client_queues[window].put_nowait(message)
                except asyncio.QueueFull:
                    logger.warning(f"Client queue full, dropping {event_type} event")
                    self.console.warning(f"A window does not read what it is sent: a message {event_type} "
                                         "is lost")

    async def serial_data_streamer(self, websocket: Any):
        """Send a window the events that _push puts into its queue"""
        client_queue = asyncio.Queue(maxsize=1000)  # Buffer up to 1000 messages
        self.client_queues[websocket] = client_queue

        try:
            while websocket in self.active_clients:
                try:
                    message_data = await client_queue.get()
                    # Only samples have a number. Before send(), which waits for a slow window
                    self._sent_seq = message_data.get("data", {}).get("seq", self._sent_seq)
                    await websocket.send(json.dumps(message_data))
                except ConnectionClosed:
                    break  # the window is gone
                except Exception as e:
                    logger.error(f"Error streaming serial data: {e}")
                    await asyncio.sleep(0.1)  # Slow down on error
        finally:
            self.client_queues.pop(websocket, None)

    async def handle_client(self, websocket: Any):
        """Handle client connection"""
        client_id = f"{websocket.remote_address[0]}:{websocket.remote_address[1]}"
        logger.info(f"Client connected: {client_id}")

        self.active_clients.add(websocket)

        # Start serial data streaming task
        serial_task = asyncio.create_task(self.serial_data_streamer(websocket))

        try:
            async for message in websocket:
                await self.handle_message(websocket, message)

        except ConnectionClosed as e:
            logger.info(f"Client disconnected: {client_id} ({e})")

        finally:
            self.active_clients.discard(websocket)  # A window that observes is not among them
            serial_task.cancel()
            self._lost_pictures.pop(websocket, None)
            self.console.leave(websocket)

            # Whoever else is there, such as the serial monitor, does not show the experiment
            if websocket is self._experiment_window:
                await self._release_session("the end of its window")

            # After the experiment, whose valve cannot wait
            await self._close_monitor_port(websocket)

    async def _release_session(self, reason: str, ended_by: str = "window"):
        """Terminate the active experiment (which zeroes its outputs and closes its files).

        Its window leaving and a shutdown can both call this at once: the calls are serialized, and the
        experiment is terminated only once.
        """
        # Take the experiment out before awaiting anything, so no other path terminates it again and
        # position updates stop reaching it at once, also while the last one still ends (CRITICAL!)
        experiment, self.active_experiment = self.active_experiment, None
        async with self._release_lock:
            if experiment:
                logger.info(f"Cleaning up active experiment due to {reason}")
                try:
                    summary = await self._terminate(experiment, ended_by)
                    logger.info(f"Experiment terminated: {experiment.experiment_id}")
                    logger.info(f"Experiment summary: {summary}")
                except Exception as e:
                    logger.error(f"Error terminating experiment during cleanup: {e}", exc_info=True)

    # Hard limit for a shutdown once it has been requested. If releasing the experiment hangs,
    # the process exits anyway, so a backend that outlives Electron cannot hold the serial port
    # or the DAQ forever
    SHUTDOWN_DEADLINE_S = 10.0

    @staticmethod
    def _watch_parent_pipe(loop: asyncio.AbstractEventLoop, shutdown_requested: asyncio.Event):
        """Wait until Electron sends 'shutdown' or the pipe breaks (Electron exited or crashed),
        then ask the event loop to shut down, and exit if that takes longer than
        SHUTDOWN_DEADLINE_S."""
        try:
            if sys.platform == "win32":
                watched = BackendServer._poll_parent_pipe_windows()
            else:
                watched = BackendServer._read_parent_pipe_posix()
        except Exception as e:
            # The pipe could not be watched at all: keep running rather than shut down by mistake
            logger.error(f"Cannot watch the parent pipe: {e}")
            return
        if not watched:
            return

        try:
            loop.call_soon_threadsafe(shutdown_requested.set)
        except RuntimeError:
            return  # the event loop has already stopped

        time.sleep(BackendServer.SHUTDOWN_DEADLINE_S)
        try:
            os.write(2, b"Shutdown did not finish in time; exiting\n")
        except OSError:
            pass
        os._exit(1)

    @staticmethod
    def _read_parent_pipe_posix() -> bool:
        """Read stdin until 'shutdown' arrives or the pipe closes.

        Returns False if stdin is neither a pipe nor a socket (Node gives a child a socket pair),
        in which case it is not watched at all.
        """
        import stat

        mode = os.fstat(sys.stdin.fileno()).st_mode
        if not (stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode)):
            logger.warning("THREEMAZE_PARENT_PIPE is set but stdin is not a pipe; not watching it")
            return False
        try:
            for line in sys.stdin:
                if line.strip() == "shutdown":
                    break
        except OSError:
            pass  # the pipe broke: Electron is gone
        return True

    @staticmethod
    def _poll_parent_pipe_windows() -> bool:
        """Poll stdin with PeekNamedPipe until 'shutdown' arrives or the pipe closes.

        A blocking read is not safe on Windows: while one thread has a synchronous read pending
        on stdin, other threads hang when they touch the standard handles (e.g. while loading
        numpy's DLL during a lazy import), which froze the event loop on the first client.
        Returns False if stdin is not a pipe, in which case it is not watched at all.
        """
        import ctypes
        import msvcrt
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetFileType.argtypes = [wintypes.HANDLE]
        kernel32.GetFileType.restype = wintypes.DWORD
        kernel32.PeekNamedPipe.argtypes = [
            wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD,
            ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD),
        ]
        kernel32.PeekNamedPipe.restype = wintypes.BOOL
        FILE_TYPE_PIPE = 3

        fd = sys.stdin.fileno()
        handle = msvcrt.get_osfhandle(fd)
        if kernel32.GetFileType(handle) != FILE_TYPE_PIPE:
            logger.warning("THREEMAZE_PARENT_PIPE is set but stdin is not a pipe; not watching it")
            return False

        available = wintypes.DWORD()
        received = b""
        while True:
            if not kernel32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
                return True  # pipe closed: Electron exited
            if available.value:
                try:
                    received += os.read(fd, available.value)  # data is waiting, so this returns at once
                except OSError:
                    return True  # the pipe broke between the peek and the read
                if b"shutdown" in received:
                    return True
            time.sleep(0.2)

    async def start(self):
        """Start the WebSocket server with automatic port selection"""
        # Try to find an available port starting from the configured port
        available_port = find_available_port(self.port)

        if available_port is None:
            logger.error(f"Could not find available port starting from {self.port}")
            raise RuntimeError(f"No available ports found (tried {self.port}-{self.port + 9})")

        # Update port if different from configured
        if available_port != self.port:
            logger.warning(f"Port {self.port} is in use, using port {available_port} instead")
            self.port = available_port

        shutdown_requested = asyncio.Event()
        if os.environ.get("THREEMAZE_PARENT_PIPE") == "1":
            # Electron writes "shutdown" to stdin before it quits, and the pipe breaks if Electron
            # dies (it spawns the backend detached, so the backend outlives a crash), so the
            # experiment always gets to zero its outputs and close its files.
            threading.Thread(
                target=self._watch_parent_pipe,
                args=(asyncio.get_running_loop(), shutdown_requested),
                name="parent-pipe",
                daemon=True,
            ).start()

        # close_timeout limits the closing handshake with each client. By then the experiment has
        # already been released, so a slow client only delays the exit
        async with websockets.serve(self.handle_client, self.host, self.port, close_timeout=2):
            # Print success message with port info for Electron to parse
            logger.info(f"WebSocket server ready on port {self.port}")

            await shutdown_requested.wait()
            logger.info("Shutdown requested; releasing experiment and hardware")
            self._shutting_down = True
            await self._release_session("backend shutdown")


def raise_priority():
    """Let Windows run this process before ordinary ones ("above normal").

    The event loop ends the pulses of the valve and hands on the samples of the ball. Beside programs that kept all its
    processors busy it got its turn up to 1 s late: a pulse of 40 ms lasted 193, and samples were lost. With this
    priority all was as on an idle PC. It takes a few percent of one processor, so the stimulus does not wait for it.
    """
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    ABOVE_NORMAL_PRIORITY_CLASS = 0x8000
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    if not kernel32.SetPriorityClass(kernel32.GetCurrentProcess(), ABOVE_NORMAL_PRIORITY_CLASS):
        logger.warning(f"The priority of this process stays as it is: {ctypes.WinError(ctypes.get_last_error())}")


def main():
    """Main entry point"""
    # There are no options: refuse any
    argparse.ArgumentParser(description="Three-Maze Python Backend Server").parse_args()
    raise_priority()

    try:
        # Create server
        server = BackendServer(host="localhost", port=8765)

        # Start server
        asyncio.run(server.start())

    except KeyboardInterrupt:
        logger.info("Server stopped by user")
    except Exception as e:
        logger.error(f"Server error: {e}")
        raise


if __name__ == "__main__":
    main()
