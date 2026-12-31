"""
A 40 wide hallway with open edges (public/mazes/Hallway02) and water at both ends: the player can
fall off and goes back to the start after 5 s. The data rows end with the experiment's id.

The settings that this file does not name are in backend/src/hallway_base.py.
"""

from backend.src.hallway_base import FallingHallwayExperiment


class Experiment(FallingHallwayExperiment):
    MAZE = 'Hallway02'

    # What the operator can change while a session runs. Reward: the backend can end a pulse up to 31 ms early
    # (docs/operator-console.md), so 30 ms may not open the valve; 300 ms is the longest pulse in the rig files
    # (maxPulseMs in rigs/). End of the trial: the floor ends at 100 cm, and one sample can move the animal by
    # 7 cm; nearer than 20 cm an animal that only shifts about at the start could end a trial
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),
                         'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}
