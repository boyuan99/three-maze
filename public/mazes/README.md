# Mazes

Each maze is a folder here with a JSON file of the same name, or a single JSON file:

```
LCorridor/
  LCorridor.json      what the animal sees, and what stands in its way
  assets/checks.png   its images, if it has any
```

[Adding scenes and experiments](../../docs/adding-scenes-and-experiments.md) says what the file can hold, and how an experiment finds its maze. `LCorridor` is the example to copy. No list has to be edited for a new maze:

- `npm run check:maze -- <Name>` names every mistake of the file at once.
- `npm test` checks that v1 builds the maze as v0.3 does, and `npm run test:render` draws it in Electron. An image that is missing, or a shape that v1 cannot make a collider of, fails there by name.
- With `npm run dev` running, `http://localhost:5173/test/render/host.html?maze=<Name>` shows it as v1 draws it.

Paths in a maze use forward slashes, and upper and lower case count, on Windows too. Files named `*.experiment.json` are experiment files of v1, not mazes: the same maze as the scene designer writes it ([ADR-0005](../../docs/adr/0005-experiment-file-format.md), [docs/v0-migration.md](../../docs/v0-migration.md)). After changing a maze here, write its experiment file again:

```bash
npm.cmd run migrate:v0 -- public/mazes/<Name>/<Name>.json --units cm --force
```

A sky is an EXR image. One without compression and in half floats loads fastest: `node tools/assets/exr-to-half.mjs sky.exr sky.exr` rewrites a sky that way. The app shows the same picture, because it turns 32-bit floats into half floats anyway.
