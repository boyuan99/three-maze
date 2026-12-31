"""Session recording: the session folder with the copies of the rig file and of the experiment
(session_dir), the data tables and logs (recorder, plan item DPR-07), the session record
session.json with crash detection (session, DPR-08a) and with the reason of everything that it does
not know (unknown), their format (formats, tables; docs/data-format-v1.md) and how to read them back
(read)."""
from .formats import FORMAT_VERSION
from .read import DataFileError, SessionFolder, changed_files, read_log, read_session, read_table
from .recorder import PreflightError, SessionRecorder, disk_preflight, estimate_bytes_per_hour
from .session import SessionRecord, find_crashed_sessions, lock_is_free, mark_crashed
from .session_dir import (EXPERIMENT_COPY, RIG_COPY, check_session_id, create_session_dir,
                          default_session_id, write_copy)
from .statistics import statistics_of
from .tables import RecordError
from .writer import FileWriter

__all__ = ["DataFileError", "EXPERIMENT_COPY", "FORMAT_VERSION", "FileWriter", "PreflightError",
           "RIG_COPY", "RecordError", "SessionFolder", "SessionRecord", "SessionRecorder",
           "changed_files", "check_session_id", "create_session_dir", "default_session_id",
           "disk_preflight", "estimate_bytes_per_hour", "find_crashed_sessions", "lock_is_free",
           "mark_crashed", "read_log", "read_session", "read_table", "statistics_of", "write_copy"]
