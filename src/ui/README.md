# The look of the program, and its basic parts

Made for the scene designer, for every window. Nothing here knows of mazes, experiments or sessions.

## Using it on a page

```vue
<script setup lang="ts">
import '../ui/base.css'
import Button from '../ui/parts/Button.vue'
</script>

<template>
  <div class="notebook my-page"> ... </div>
</template>
```

- The page's root has the class `notebook`. There is one of it on a page: menus, dialogs and tooltips are put into it. All rules of `base.css` hold inside it only, so the pages of v0.3 go on as they are.
- `document.documentElement.dataset.theme = 'light'` (or `'dark'`) before the page is shown: the tokens hold for the element with `data-theme` and all in it. A part of a page can have a theme of its own.
- `await document.fonts.load('400 13px Geist')` before the first picture, and the same for the other faces that are used: a panel is placed by the size of its letters.
- The root has no place or size of its own. A page that fills its window says `position: fixed; inset: 0; overflow: hidden`, and what scrolls in it has the class `scroll`.
- In a window without the system's title bar, `--window-buttons` is the width that the system's buttons take at the right.

`npx vite` and `/test/ui/parts.html` (`?theme=dark`) show every part in every state.

## The parts

| Part | For |
|---|---|
| `Button`, `IconButton`, `MenuButton`, `ActionLine`, `AddLine` | things to press. An icon alone has its words as tooltip and accessible name |
| `Words`, `OnOff`, `Picker` | one of a few in a row, on or off, one of many in a list that can be searched |
| `NumberInput`, `TextInput`, `NameField`, `FindField` | fields. A number is dragged, typed (`100/2`, `+=5`, other units if it is given `units`) or stepped with the arrow keys |
| `Section`, `Row`, `Figure`, `Empty`, `MarkTag`, `Keys`, `Icon` | a sheet of ruled rows, figures that can only be read, a page with nothing on it yet, the number of a remark, a shortcut |
| `Entry`, `LineList` | lines of a contents list; a list of thousands of lines, of which only those in view are on the page |
| `Dialog`, `Popover`, `Menu` | what floats. They take the focus, give it back, close with Escape and stay inside the window; in a `Dialog` Ctrl+Enter presses the primary button |
| `Splitter` | the edge between two columns, to drag |

| Module | For |
|---|---|
| `tip.ts` | `v-tip="'What it does'"`, or `{ text, keys, side }`: the one tooltip of the page |
| `whole.ts` | `v-whole`: tells in full what an ellipsis cuts off, and nothing where all of it fits |
| `focus.ts` | where the keyboard goes when a dialog, menu or picker opens, and back when it closes |
| `place.ts` | where a floating panel stands beside its anchor |
| `drag.ts` | something held with the mouse; Escape puts it back |
| `numbers.ts` | numbers as people type and read them |
| `icons.ts` | [Phosphor](https://github.com/phosphor-icons/core)'s icons as paths, written by `tools/ui/icons.mjs`: add a name there |

## Rules of the look

The direction is "lab notebook": ink on paper. `tokens.css` holds every size, colour and duration; components use tokens only.

- Hierarchy comes from type, rules and white space. Boxes are for what floats: menus, dialogs, pickers.
- Colour means something: blue is selected or can be followed, green is a success, yellow a warning, red an error. Nothing else is coloured, except pictures.
- Geist for words, Geist Mono for figures, keys and names of things in files, Instrument Serif only for the name of what a page is about and for titles, with a 1 of its own that nobody takes for an l (`InstrumentSerif-One.woff2`). All three under the SIL Open Font License (`fonts/`).
- Every control has a hover, focus, disabled, empty and mixed state and works from the keyboard. A long name ends in an ellipsis and never pushes its neighbours out.
- Both themes are designed. Text has a contrast of 4.5:1 or more, signs that carry meaning 3:1.
- Words are plain and exact, in sentence case, and say what a thing does.
- Motion is short (`--quick`, `--slow`) and goes for those who ask the system for less of it.

`npm run typecheck:vue` finds what tsc does not see in a component: a module, export, name or prop that is not there.
