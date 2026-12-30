"""An L-shaped corridor with a pillar (public/mazes/LCorridor), and water at the end of the second arm."""

from backend.src.hallway_base import HallwayExperiment


class Experiment(HallwayExperiment):
    MAZE = 'LCorridor'
    SCENE_NAME = 'l_corridor'
    TRIAL_END_X = 55.0  # 15 before the wall at the end

    # What the operator can change while a session runs: name, unit, lowest and highest value. A pulse can end
    # 31 ms early, so 30 ms may not open the valve; 300 ms is the longest pulse in rigs/. The second arm
    # reaches from x = 10 to 70
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),
                         'TRIAL_END_X': ('Trial ends at x', 'cm', 20, 65)}

    def trial_ended(self):
        return self.position[0] >= self.TRIAL_END_X
