<script setup lang="ts">
// A change of the world as an action: which world, where the animal appears there, and what is seen
// between the two.
import { computed } from 'vue'
import type { Action, Operand } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { sourceOf, switchAction, switchOf } from '../../../task/parts.ts'
import type { Switch } from '../../../task/parts.ts'
import { worldsNamed } from '../../../task/situation.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import { namesIn } from '../menus.ts'
import OperandField from './OperandField.vue'
import PassageFields from './PassageFields.vue'

const props = defineProps<{
  action: Action
  write: (draft: Scope, action: Action) => void
  /** What nobody sees of the change, as a sentence. */
  unseen?: string
}>()
const ui = useDesigner()
const edit = useEdit()
const now = computed(() => switchOf(props.action)!)
const worlds = computed(() => Object.keys(ui.file.value.worlds))
/** The spawn points that every world it can lead to has. */
const spawns = computed(() => {
  const named = worldsNamed(ui.file.value, now.value.world), targets = named.length ? named : worlds.value
  return namesIn(ui.file.value, 'spawns', targets).filter(one => one.worlds.length === targets.length).map(one => one.id)
})
const writePart = (draft: Scope, next: Partial<Switch>) => props.write(draft, switchAction({ ...now.value, ...next }))
const change = (next: Partial<Switch>) => edit.apply('Change the switch', draft => writePart(draft, next))
const writeWorld = (draft: Scope, world: Operand) =>
  writePart(draft, { world, spawn: sourceOf(world) || sourceOf(now.value.world) ? null : now.value.spawn })
</script>

<template>
  <span class="switch">
    <span class="switch__line">
      <span class="switch__verb">go to world</span>
      <OperandField
        :value="now.world" :write="writeWorld" label="World" step="Go to another world" type="text" :values="worlds"
        wanted="context" :plain="worlds.at(-1)"
      />
    </span>
    <PassageFields
      :spawn="now.spawn" :keeps="now.keeps" :transition="now.transition" :spawns="spawns" @change="change" @write="writePart"
    />
    <span v-if="unseen" class="switch__unseen">{{ unseen }}</span>
  </span>
</template>

<style scoped>
.switch { display: block; }
.switch__line { display: flex; align-items: center; min-height: 26px; }
.switch__verb { margin-right: auto; }
.switch__unseen { display: block; padding: 2px 0 6px; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
</style>
