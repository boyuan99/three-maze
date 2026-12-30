<script setup lang="ts">
// What the session rests on, part by part (health.ts), with the last minute of the stimulus and of the ball as a line that is whole where all was
// well.
import { computed } from 'vue'
import { minuteOf } from '../../console/charts.ts'
import { shortFile } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { vTip } from '../../ui/tip.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import { useFiles } from './files.ts'
import { healthOf } from './health.ts'

defineSlots<{ title?(): unknown }>()
const { session, alarms, now, view, size } = useControl(), { show } = useFiles()
const parts = computed(() => healthOf(session.value!, now.value, { waterShutAt: view.waterShutAt, isNarrow: size.value.width < 1300 }))
const toneOf = (part: string) => alarms.value.find(one => one.part === part)?.tone ?? ''
</script>

<template>
  <Module title="Health" room="list" ruled data-key="module health">
    <template v-if="$slots.title" #title><slot name="title" /></template>
    <dl class="parts scroll" :class="{ 'is-old': session!.state === 'lost' }">
      <div v-for="{ id, name, value, more, line, file } in parts" :key="id" class="part" :class="toneOf(id) && `is-${toneOf(id)}`" :data-key="`part ${id}`">
        <dt><Icon v-if="toneOf(id)" :name="toneOf(id) === 'bad' ? 'warning-octagon' : 'warning'" :size="14" />{{ name }}</dt>
        <dd><b v-if="value">{{ value }}</b><span v-whole class="clip">{{ more }}</span></dd>
        <span v-if="line" v-tip="'The last minute'" class="minute" role="img" :aria-label="`${name} in the last minute`">
          <i v-for="{ kind, left, width } in minuteOf(session!, line, now)" :key="left" :class="kind" :style="{ left: `${left}%`, width: `${width}%` }" />
        </span>
        <span v-if="file" class="part__file"><span v-whole class="clip">{{ shortFile(file) }}</span><IconButton icon="folder-open" label="Show it in the folder" :size="20" :icon-size="14" :data-key="`health ${id}`" @click="show(file)" /></span>
      </div>
    </dl>
  </Module>
</template>

<style scoped>
.parts { flex: 1; min-height: 0; margin-right: -14px; padding-right: 8px; scrollbar-gutter: stable; }
/* With a sign before it the name takes the room that it needs */
.part { position: relative; display: grid; grid-template-columns: minmax(68px, auto) minmax(0, 1fr); align-items: start; padding: 4px 0; border-bottom: 1px solid var(--rule); line-height: 19px; }
.part dt { display: flex; align-items: center; gap: 5px; padding-right: 8px; color: var(--ink-3); white-space: nowrap; }
.part dd { display: flex; align-items: baseline; gap: 8px; min-width: 0; font-size: var(--text-label); color: var(--ink-3); }
.part dd > b { flex: none; font-size: var(--text-body); color: var(--ink); white-space: nowrap; }
.part__file { grid-column: 2; display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; font: var(--regular) var(--text-note)/17px var(--mono); color: var(--ink-3); }
.part__file .icon-button { margin: -2px 0; color: var(--ink-3); }
/* What nobody has heard of for a while is quiet */
.is-old .part:not(.is-bad) dd > b { color: var(--ink-3); }
.part.is-bad :is(dt, b, dd) { color: var(--red); }
.part.is-warned :is(dt, b, dd) { color: var(--yellow); }
/* Seconds that went wrong are taller and have a colour */
.minute { position: relative; grid-column: 2; display: block; height: 9px; margin: 3px 0 2px; }
.minute i { position: absolute; bottom: 3px; height: 2px; background: var(--tick); }
.minute i.is-before { background: none; }
.minute i.is-none { bottom: 0; height: 8px; background: var(--red); }
.minute i.is-slow { bottom: 0; height: 8px; background: var(--yellow); }
</style>
