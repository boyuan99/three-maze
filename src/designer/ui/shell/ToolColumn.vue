<script setup lang="ts">
// The drawing tools, each with its key, over the left edge of the 3D view; under them the parts that
// can be inserted ready-made and the list of all commands. On a low plate the column scrolls.
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import { useOneStop } from '../../../ui/parts/oneStop.ts'
import { vTip } from '../../../ui/tip.ts'

const ui = useDesigner()
const { box, stop, onFocus, onKey } = useOneStop()
/** Commands of src/designer/app/commands.ts; a gap stands between the groups. */
const GROUPS = [
  ['tool-select'], ['tool-wall', 'tool-floor', 'tool-box', 'tool-cylinder', 'tool-sphere', 'tool-panel'], ['tool-zone', 'tool-spawn', 'tool-light'],
  ['tool-measure'], ['insert-part', 'palette'],
]
const BUTTONS = GROUPS.flatMap((ids, group) => ids.map((id, i) => {
  const { title, icon = '', keys, on } = ui.command(id)
  return { id, icon, name: id === 'palette' ? 'All commands' : title, key: keys?.[0], isTool: !!on, hasGap: group > 0 && i === 0 }
}))
</script>

<template>
  <div ref="box" class="tools" role="toolbar" aria-label="Tools" aria-orientation="vertical" @focusin="onFocus" @keydown="onKey">
    <button
      v-for="({ id, icon, name, key, isTool, hasGap }, i) in BUTTONS" :key="id" v-tip="{ text: name, keys: key, side: 'right' }" type="button" class="tool"
      :class="{ 'is-on': ui.isOn(id), 'has-gap': hasGap }" :tabindex="i === stop ? 0 : -1" :aria-label="name" :aria-pressed="isTool ? ui.isOn(id) : undefined"
      @click="ui.run(id)"
    >
      <Icon :name="icon" :size="18" /><span v-if="isTool" class="tool__key">{{ key }}</span>
    </button>
  </div>
</template>

<style scoped>
.tools { position: absolute; left: 12px; top: 12px; display: flex; flex-direction: column; max-height: calc(100% - 24px); overflow: hidden auto; scrollbar-width: none; background: var(--plate); border-radius: var(--radius-m); }
.tool { display: flex; align-items: center; flex: none; gap: 7px; width: 46px; height: 28px; padding-left: 7px; border-radius: var(--radius-m); color: var(--ink-2); outline-offset: -2px; }
.tool.has-gap { margin-top: 10px; }
.tool__key { font: var(--regular) var(--text-key)/16px var(--mono); color: var(--ink-3); }
.tool:hover { background: var(--wash); color: var(--ink); }
.tool.is-on { background: var(--blue-wash); color: var(--blue); }
.tool.is-on .tool__key { color: var(--blue); }
</style>
