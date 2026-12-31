# Skies

Backgrounds for experiment worlds (`environment.skybox` in an experiment file): equirectangular EXR images, the whole sphere around the animal. The scene designer offers them with their previews and copies the chosen one into the experiment's `assets/` folder, so an experiment never depends on this folder.

| Kind | What it gives an animal | Skies |
|---|---|---|
| `sky` | sun and clouds over an even ground: light with a direction, or without | clear-noon, clouds-noon, overcast, sunrise, sunset, dusk, night-moon |
| `landscape` | landmarks on a natural horizon | alps-meadow, hills-dawn, grassland-noon, forest-fog, forest-edge, beach, snow, desert, fog, low-sun |
| `city` | large landmarks with straight edges, and streets that lead away | four-sides, city-square, crossroads, night-city |
| `room` | walls close by, with doors, windows and lamps | white-room, studio, hall, laboratory, colonnade, tunnel, cave |

`skies.json` says in one sentence what each of them gives (`note`). Directions are as seen from the start: the sun, or the landmark that matters most, stands straight ahead at heading 0, so that it favours neither side of a maze; `skybox.yaw` turns the picture. `hour` says how light it is.

All of them come from [Poly Haven](https://polyhaven.com/) and are in the public domain ([CC0 1.0](https://polyhaven.com/license), which the page of each original states). `skies.json` names the original, its author, its page and its SHA-256, and what was changed:

- The brightness suits the hour and a display without tone mapping, and the highlights are rolled off, so that only the sun or a lamp is white. In some pictures the regions were first brought closer together in brightness, since a window can be 100 times brighter than the wall beside it. They are pictures, not measurements of light: how bright a sky is on a rig depends on the display.
- Name plates, warning signs and passers-by were painted over.
- The first ten are 1024 x 512 pixels, the others 2048 x 1024, which is 5.7 pixels per degree; both are finer than the eyes of mice and rats. The ground far below the horizon is a little soft: the floor of a maze hides it.

`tools/skies/convert.py` does this and writes this folder; add a sky there. A sky that experiments already use must keep its bytes: the designer knows it by its hash.

Sky images whose directions carry chosen cues (a cue card, landmarks, a skyline, stripes) are drawn in the scene designer.
