<script setup lang="ts">
// The tray under the middle column: the problems, or the materials. Folded, it is one line that says
// the worst problem in full words, with its repair.
import { computed } from 'vue'
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import Splitter from '../../../ui/parts/Splitter.vue'
import MaterialTray from '../look/MaterialTray.vue'
import ProblemList from '../problems/ProblemList.vue'
import { useProblemActions } from '../problems/actions.ts'

const ui = useDesigner()
const { bench } = ui
const { show, repair, repairOf } = useProblemActions()
const worst = computed(() => ui.problems.value[0])
const mend = computed(() => worst.value ? repairOf(worst.value) : null)
/** What can be in it, by the command that shows it, and how much that is. */
const counts = computed(() => ({ problems: ui.problems.value.length, materials: Object.keys(ui.world.value.materials ?? {}).length }))
</script>

<template>
  <section class="tray" :class="{ 'is-open': bench.panels.tray }" :style="bench.panels.tray ? { height: `${bench.sizes.tray}px` } : {}" aria-label="Problems and materials">
    <Splitter v-if="bench.panels.tray" :value="bench.sizes.tray" :min="120" :max="520" side="bottom" label="Height of the tray" :usual="208" @change="value => { bench.sizes.tray = value }" />
    <header class="tray__head">
      <button v-for="(count, id) in counts" :key="id" type="button" class="tray__tab" :class="{ 'is-on': ui.isOn(id) }" :aria-expanded="ui.isOn(id)" @click="ui.run(id)">
        {{ ui.command(id).title }}<span class="tray__count">{{ count || '' }}</span>
      </button>
      <template v-if="!bench.panels.tray && worst">
        <MarkTag :number="1" :severity="worst.severity" />
        <button type="button" class="tray__worst clip" @click="show(worst)">{{ worst.message }}</button>
        <button v-if="mend" type="button" class="link tray__fix clip" @click="repair(worst)">{{ mend.label }}</button>
      </template>
      <span class="tray__push" />
      <IconButton :icon="bench.panels.tray ? 'caret-down' : 'caret-up'" :label="bench.panels.tray ? 'Fold' : 'Open'" :size="24" :icon-size="12" @click="bench.panels.tray = !bench.panels.tray" />
    </header>
    <div v-if="bench.panels.tray" class="tray__body">
      <ProblemList v-if="bench.tray === 'problems'" />
      <MaterialTray v-else />
    </div>
  </section>
</template>

<style scoped>
/* Messages stand above it */
.tray { anchor-name: --foot; position: relative; display: flex; flex-direction: column; flex: none; min-height: 0; border-top: 1px solid var(--rule); background: var(--page); }
.tray__head { display: flex; align-items: center; gap: 8px; flex: none; height: 32px; padding: 0 8px 0 12px; font-size: var(--text-label); }
.tray__tab { display: flex; flex: none; gap: 6px; height: 24px; padding: 0 8px; line-height: 24px; border-radius: var(--radius-s); color: var(--ink-3); }
.tray__tab:hover { background: var(--wash); color: var(--ink); }
.tray__tab.is-on { color: var(--ink); font-weight: var(--medium); }
.tray__count { font: var(--regular) var(--text-note)/24px var(--mono); color: var(--ink-3); }
.tray__worst { min-width: 0; flex: 0 1 auto; color: var(--ink-2); }
.tray__worst:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--ink-4); }
.tray__fix { flex: 0 10 auto; font-weight: var(--medium); }
.tray__push { flex: 1; }
.tray__body { flex: 1; display: flex; min-height: 0; }
</style>
