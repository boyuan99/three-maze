# The scene designer's interface

Vue components over plain modules. What the designer knows and does is in `src/designer/core`, `src/designer/app` and the modules beside them, which run in Node; here is only what a person sees and touches. How the designer works as a whole is in [docs/scene-designer.md](../../../docs/scene-designer.md), how one works with it in the [guide](../../../docs/scene-designer-guide.md).

| Folder | What is in it |
|---|---|
| `parts/` | a colour field and the sign of a material. [All other basic parts](#the-basic-parts-and-the-look) are in `src/ui` |
| `shell/` | the frame: top bar, tools, legend, caption, tray, command list, messages, and opening and saving as a person meets them (`files.ts`) |
| `world/`, `task/`, `file/` | the three workspaces, each with its list (`*Contents.vue`), middle (`*Plate.vue`) and data sheet (`*Sheet.vue`); in `task/` the sheets are in `sheets/` and the fields for actions, conditions and values in `fields/` |
| `look/` | materials, patterns, images, skies, and what an animal resolves of them |
| `start/`, `walk/` | the first page; walk mode |
| `problems/`, `dialogs/` | the list of problems and what one can do about them; everything `bench.dialog` can open |

What a component works out goes into a `.ts` file beside it, which a test in `test/frontend/designer/ui` can run in Node.

## How a component gets at things

`useDesigner()` (`context.ts`) gives the model, the workbench and reactive mirrors of both:

- `file`, `world`, `worldId`, `scope` (all three together, as commands and descriptions take them), `selection`, `result`, `scene`, `problems`, `sidecar` are shallow references: the objects in them are frozen and replaced as a whole with every change. Never change them in place.
- `bench` is reactive and may be set directly: the workspace, the tool, overlays, open panels, the dialog.
- `run(id)`, `can(id)`, `isOn(id)` are the commands of `src/designer/app/commands.ts`, and `command(id)` has the name, the icon and the keys of one. A thing that has a command is done through it, so that menus, keys and buttons agree.
- `isHidden(ref)`, `isLocked(ref)` say what is hidden or locked, also with the group it is in, and `imageUrl(path)` gives the URL of an image of the experiment, or null until it is there. A template that asks follows along; one that asks the model does not.
- `notify()` says something in passing, `ask()` asks a question and waits for the answer.

`useFiles()` opens, creates and saves, with the questions before something is lost.

`useEdit()` (`edit.ts`) changes the experiment from a field:

```vue
<Row label="Height">
  <NumberInput :value="wall.height" :unit="unit" :units="lengthsIn(unit)" :min="0.1" label="Height" v-on="edit.field('Change the height', (draft, value) => setHeight(draft, value))" />
</Row>
```

A typed value is one undo step, dragging a number or a colour is one gesture drawn live, arrow keys pressed in a row join into one step. `edit.apply(label, change)` is for a finished change, `{ whole: true }` for one that reaches into other worlds.

A name that somebody types is judged by `nameProblem()` and given by `renameThing()` (`src/designer/app/names.ts`; for the things of a task `src/designer/task/edit.ts`), so that the reason why it cannot be is the same everywhere. Numbers are written by `numberText()` (`src/ui/numbers.ts`), sizes and lists of names by `sizeIn()`, `plural()` and `listed()`, and what went wrong by `reasonOf()` (`src/designer/core/numbers.ts`, `words.ts`).

A data sheet of the World workspace gets its things and figures with `useSheet()` (`world/sheet.ts`), and `world/ShapeSheet.vue` is the frame of those of all shapes; [docs/scene-designer.md](../../../docs/scene-designer.md#how-to-add-something) says how to add one. The Task workspace has its own state, what is picked and how it is shown, in `useTask()` (`task/store.ts`).

## The basic parts and the look

Buttons, fields, rows, lists, menus, dialogs, tooltips, icons and the design tokens are the program's: [src/ui](../../ui/README.md) says what there is and how it should look, and everything there is made for any window. What it lacks because it is about experiments is here:

| Here | For |
|---|---|
| `parts/ColorInput.vue`, `colour.ts` | a colour, with the colours the experiment has already; how much light it gives |
| `parts/Swatch.vue` | a material as it looks |
| `storage.ts` | what the page remembers between sessions; where a browser forbids that, until it is closed |
| `size.ts` | the size of an element and how fine the screen is, for what is drawn to fit them |
| `tokens.css`, `base.css` | the sizes of the graph and of the caption, and the colours of the 3D view (`--scene-*`) |

`ColorInput` and `NumberInput` tell a drag in the form that `edit.field()` takes. A field for a length gets the units that can be typed behind it from `lengthsIn()` (`src/designer/core/numbers.ts`).

To the rules of the look the designer adds:

- Green is also a zone, and yellow a spawn point. Pictures of stimuli have the colours they have.
- In the dark theme the drawing lies lighter than the page around it.
- Words say what a thing does for the experiment. Lengths always have their unit.
- A sign alone has a tooltip with its name and its key.

## Checking it

- `npm run typecheck:vue` finds what tsc does not see in a component: a module, export, name or prop that is not there, and a call with too few or too many arguments.
- `npm run test:designer -- <names>` runs the real page in hidden windows and photographs it ([test/designer/README.md](../../../test/designer/README.md)). Look at the pictures, in both themes.
- `/test/ui/parts.html` shows every basic part in every state.
