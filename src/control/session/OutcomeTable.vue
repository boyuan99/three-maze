<script setup lang="ts">
// The trials by how they have ended, block by block or world by world: how many there were, a bar with the share of each outcome, and the share
// itself, for this decides whether a session was good. While the session runs the last blocks are in view, the one that runs in ink.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { percent } from '../../console/outcomes.ts'
import type { Row } from '../../console/outcomes.ts'
import Words from '../../ui/parts/Words.vue'
import { vWhole } from '../../ui/whole.ts'
import OutcomeMark from '../parts/OutcomeMark.vue'
import { useOutcomes } from './outcomes.ts'
import { useShown } from './shown.ts'
import { useSize } from './size.ts'

/** Of a session that is over: across the window, with room for more */
const props = defineProps<{ all?: boolean }>()
const { session, isRunning, view } = useShown(), { kinds, table, by, ways } = useOutcomes()
const BY = [{ value: 'block', label: 'Block' }, { value: 'world', label: 'World' }] as const
/** One row says the same as that of all */
const rows = computed(() => ways.value.length ? table.value.rows : [])
const now = computed(() => isRunning.value ? session.value?.status[by.value] : undefined)
const root = ref<HTMLElement | null>(null), size = useSize(root), isNarrow = computed(() => size.value.width < 300)
/** So many have a column of their own, by the room that there is; the others are in the bar */
const most = computed(() => props.all ? Math.max(2, Math.min(6, Math.floor((size.value.width - 440) / 114))) : isNarrow.value ? 2 : 3), shown = computed(() => kinds.value.slice(0, most.value))
const nameOf = ({ name }: Row) => name || (by.value === 'block' ? 'no block' : 'no world')
const words = ({ counts, trials }: Row) => kinds.value.map(({ label }, i) => `${label} ${counts[i]} of ${trials}`).join(', ')

const list = ref<HTMLElement | null>(null)
watch(() => rows.value.length, async () => {
  await nextTick()
  if (!props.all && list.value) list.value.scrollTop = list.value.scrollHeight
})
onMounted(() => { if (!props.all && list.value) list.value.scrollTop = list.value.scrollHeight })
</script>

<template>
  <div ref="root" class="table" :class="{ 'is-wide': all, 'is-tight': all && size.width < 760, 'is-narrow': !all && isNarrow }" role="table" :style="{ '--kinds': shown.length }" data-key="outcome table">
    <div class="line is-head" role="row">
      <Words v-if="ways.length > 1" :value="by" :options="BY" label="The trials by" class="by" data-key="outcomes-by" @change="view.outcomesBy = $event" />
      <span v-else role="columnheader">{{ by === 'block' ? 'Block' : 'World' }}</span>
      <span class="is-right" role="columnheader">Trials</span><span />
      <span v-for="{ label, shape, isRewarded } in shown" :key="label" class="kind" role="columnheader"><OutcomeMark :shape="shape" :full="isRewarded" /><span v-whole class="clip">{{ label }}</span></span>
      <span v-if="all" class="is-right" role="columnheader">With water</span>
    </div>
    <div ref="list" class="lines scroll">
      <!-- A block or a world can be called All, too -->
      <div v-for="(row, k) in [...rows, table.all]" :key="k < rows.length ? `its ${row.name}` : 'all'" class="line" :class="{ 'is-now': k < rows.length && row.name === now, 'is-all': k === rows.length }" role="row" :aria-label="words(row)">
        <span v-whole class="clip name" role="cell">{{ k === rows.length ? 'All' : nameOf(row) }}</span>
        <span class="figure is-right" role="cell">{{ row.trials }}<template v-if="!isNarrow && row.planned !== undefined && row.planned !== row.trials + row.void"> of {{ row.planned }}</template></span>
        <span class="bar" role="presentation"><i v-for="({ label, isRewarded }, i) in kinds" v-show="row.counts[i]" :key="label" :class="[isRewarded ? 'is-good' : 'is-other', `is-${i}`]" :style="{ flexGrow: row.counts[i] }" /></span>
        <span v-for="({ label }, i) in shown" :key="label" class="figure is-right" role="cell"><i v-if="all">{{ row.counts[i] }}</i><b>{{ percent(row.counts[i]!, row.trials) }}</b></span>
        <span v-if="all" class="figure is-right" role="cell">{{ row.rewarded }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.table { display: flex; flex-direction: column; flex: 1; min-height: 0; font-size: var(--text-label); }
.lines { flex: 0 1 auto; min-height: 0; margin-right: -14px; padding-right: 14px; }
.line { display: grid; grid-template-columns: minmax(44px, 74px) 62px minmax(36px, 1fr) repeat(var(--kinds), minmax(44px, 68px)); align-items: center; column-gap: 10px; height: 21px; border-bottom: 1px solid var(--rule); color: var(--ink-2); }
.line.is-head { flex: none; height: 20px; border-color: var(--rule-firm); font-size: var(--text-note); color: var(--ink-3); }
.by { min-width: max-content; margin-left: -8px; }
.kind { display: flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 0; }
.is-right { text-align: right; }
.name { font-weight: var(--medium); }
.figure { font: var(--regular) var(--text-note)/20px var(--mono); letter-spacing: -0.02em; white-space: nowrap; }
.figure i { color: var(--ink-3); }
.figure b { display: inline-block; min-width: 6ch; }
.table.is-narrow .line { grid-template-columns: minmax(58px, 1fr) 29px minmax(26px, 1fr) repeat(var(--kinds), 42px); column-gap: 7px; }
.table.is-narrow .figure b { min-width: 0; }
.line.is-now .name, .line.is-now b { font-weight: var(--semibold); color: var(--ink); }
.line.is-all { position: sticky; bottom: 0; border-bottom: 0; border-top: 1px solid var(--rule-firm); margin-top: -1px; background: var(--page); }
/* The shares of a whole: the one that brings water green, the others in tones of ink, with the page between them */
.bar { display: flex; gap: 2px; height: 8px; }
.bar i { flex: 0 1 0; min-width: 2px; background: var(--tick); }
.bar i.is-good { background: var(--green); }
.bar i.is-good:not(.is-0) { background: color-mix(in srgb, var(--green) 55%, var(--page)); }
.bar i.is-other:nth-child(even) { background: var(--rule-firm); }
.table.is-wide { margin: 0 var(--edge); font-size: var(--text-body); }
.table.is-wide .lines { margin-right: 0; padding-right: 0; }
.table.is-wide .line { grid-template-columns: minmax(80px, 200px) 90px minmax(120px, 1fr) repeat(var(--kinds), minmax(90px, 130px)) 96px; column-gap: 24px; height: 30px; }
.table.is-wide.is-tight .line { column-gap: 12px; }
.table.is-wide .line.is-head { height: 28px; font-size: var(--text-label); }
.table.is-wide .figure { font-size: var(--text-figure); }
.table.is-wide .bar { height: 10px; }
</style>
