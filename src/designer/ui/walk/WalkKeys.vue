<script setup lang="ts">
// Which key does what: a few at the start of a walk, all of them when asked for (?).
import { computed } from 'vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Keys from '../../../ui/parts/Keys.vue'
import Words from '../../../ui/parts/Words.vue'
import { CARD } from './keys.ts'
import { useWalk } from './useWalk.ts'

const { state, worlds, beginIn } = useWalk()
const lines = computed(() => CARD.filter(line => state.keys === 'full' || !line.more))
const places = worlds.map((world, i) => ({
  value: world, label: world, tip: i === 0 ? 'A session starts in this world' : 'The world you are editing',
}))
</script>

<template>
  <section class="card" aria-label="Keys">
    <div v-if="places.length > 1" class="card__begin">
      <span>Start in</span><Words :value="state.world" :options="places" label="World to start in" @change="beginIn" />
    </div>
    <dl class="card__keys">
      <template v-for="line in lines" :key="line.does">
        <dt><Keys v-for="key in line.keys" :key="key" :keys="key" /></dt><dd>{{ line.does }}</dd>
      </template>
    </dl>
    <IconButton class="card__close" icon="x" label="Close" keys="?" :size="22" :icon-size="12" @click="state.keys = null" />
  </section>
</template>

<style scoped>
.card {
  position: relative; margin: 16px; padding: 12px 40px 12px 16px; border: 1px solid var(--rule-firm);
  border-radius: var(--radius-l); background: var(--plate); box-shadow: var(--shadow); font-size: var(--text-label);
  animation: arrive var(--slow) var(--ease);
}
@keyframes arrive { from { opacity: 0; transform: translateY(6px); } }
.card__begin {
  display: flex; align-items: center; gap: 6px; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--rule);
  color: var(--ink-3);
}
.card__keys { display: grid; grid-template-columns: auto auto; gap: 5px 14px; align-items: center; }
.card__keys dt { display: flex; gap: 3px; }
.card__keys dd { color: var(--ink-2); line-height: 18px; }
.card__close { position: absolute; right: 8px; top: 8px; }
</style>
