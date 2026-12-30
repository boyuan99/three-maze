"""
A 40 wide hallway with walls all around (public/mazes/Hallway04) and water at both ends.

The settings that this file does not name are in backend/src/hallway_base.py.
"""

from backend.src.hallway_base import HallwayExperiment


class Experiment(HallwayExperiment):
    MAZE = 'Hallway04'
    SCENE_NAME = 'wide70'

    # What the operator can change while a session runs. Reward: the backend can end a pulse up to 31 ms early
    # (docs/operator-console.md), so 30 ms may not open the valve; 300 ms is the longest pulse in the rig files
    # (maxPulseMs in rigs/). End of the trial: the walls are at 100 cm, and one sample can move the animal by
    # 7 cm; nearer than 20 cm an animal that only shifts about at the start could end a trial
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),
                         'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}

    def setup_notes(self):
        return ["Hallway width: 40.0m (wide version)", *super().setup_notes()]
