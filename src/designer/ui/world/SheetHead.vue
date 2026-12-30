<script setup lang="ts">
// The head of a data sheet: what kind of thing it is and in which group, hide, lock and everything
// else one can do with it, its name, and where it is in the world.
import { computed } from 'vue'
import { nameProblem, renameThing } from '../../app/names.ts'
import { fixedName } from '../../core/commands.ts'
import { isPlaced, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import NameField from '../../../ui/parts/NameField.vue'
import KeyPlan from './KeyPlan.vue'
import { sheetMenu } from './menus.ts'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{
  refs: readonly Ref[]
  kind: string
  /** The groups it is in, outermost first. */
  groups?: readonly Id[]
  /** A name that is no name: '3 walls'. */
  title?: string
  menu?: MenuItem[]
}>()
const ui = useDesigner()
const { model } = ui
const only = computed(() => props.refs.length === 1 ? props.refs[0]! : null)
const name = computed(() => props.title ?? (only.value ? parseRef(only.value).id : ''))
const fixed = computed(() => props.title !== undefined || !only.value ? '' : fixedName(only.value))
const check = (text: string) => only.value ? nameProblem(ui.scope.value, only.value, text) : null
const items = computed(() => props.menu ?? sheetMenu(ui, only.value))
const chooseGroup = () => model.doc.select([`object:${props.groups!.at(-1)}`])

const placed = computed(() => props.refs.filter(isPlaced))
const state = computed(() => {
  const { value: refs } = placed
  return { hidden: refs.every(ui.isHidden), locked: refs.every(ui.isLocked), someLocked: refs.some(ui.isLocked) }
})
const lockWords = computed(() => {
  if (props.refs.length > 1) return state.value.locked ? 'Their places and sizes are locked.' : 'Some of them are locked.'
  // A spawn point and a light have no size
  return /^(spawn|light):/.test(only.value ?? '') ? 'Its place is locked.' : 'Its place and size are locked.'
})
</script>

<template>
  <header class="head">
    <p class="head__kind">
      <template v-if="groups?.length">
        {{ kind }} in
        <button v-tip="groups.join(' / ')" type="button" class="link clip" :aria-label="`Select the group ${groups.at(-1)}`" @click="chooseGroup">
          {{ groups.at(-1) }}
        </button>
      </template>
      <span v-else v-whole class="clip">{{ kind }}</span>
    </p>
    <div class="head__actions">
      <template v-if="placed.length">
        <IconButton
          :icon="state.hidden ? 'eye-slash' : 'eye'" :label="state.hidden ? 'Show' : 'Hide while building'" keys="H"
          @click="ui.run('hide')"
        />
        <IconButton
          :icon="state.locked ? 'lock-simple' : 'lock-simple-open'" :label="state.locked ? 'Unlock' : 'Lock in place'" keys="Ctrl+L"
          @click="model.setLocked(placed, !state.locked)"
        />
      </template>
      <MenuButton :items="items" label="More" />
    </div>
    <NameField :key="refs.join()" :name="name" :check="check" :fixed="fixed" class="head__name" @change="text => renameThing(ui, only!, text)" />
    <KeyPlan v-if="placed.length" :refs="placed" class="head__plan" />
    <p v-if="state.someLocked" class="head__locked">
      <Icon name="lock-simple" :size="13" />{{ lockWords }}
      <button type="button" class="link" @click="model.setLocked(placed, false)">Unlock</button>
    </p>
  </header>
</template>

<style scoped>
.head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; column-gap: 12px; }
.head__kind {
  align-self: center; display: flex; gap: 4px; min-width: 0; font-size: var(--text-label); line-height: 28px; color: var(--ink-3);
  white-space: nowrap;
}
.head__actions { display: flex; margin-right: -6px; }
.head__actions :deep(button) { color: var(--ink-3); }
.head__actions :deep(button:hover) { color: var(--ink); }
/* At the top, so that it stands at the same height whatever the shape of the plan beside it is */
.head__name { align-self: start; }
.head__locked { grid-column: 1 / -1; margin-top: 10px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.head__locked .icon { display: inline-block; margin: 0 6px 0 0; vertical-align: -2px; }
.head__plan { justify-self: end; align-self: start; margin: 2px -4px -4px; }
</style>
