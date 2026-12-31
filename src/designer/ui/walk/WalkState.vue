<script setup lang="ts">
// What stands in the picture before there is one: what is being loaded, said calmly and only if it takes
// a moment; or what is missing, with the way back.
import { computed } from 'vue'
import Button from '../../../ui/parts/Button.vue'
import { vWhole } from '../../../ui/whole.ts'
import { useWalk } from './useWalk.ts'

const { walk, state, leave } = useWalk()
const several = computed(() => state.phase.name === 'missing' && state.phase.images.length > 1)
const loading = computed(() => {
  if (state.phase.name !== 'loading') return ''
  const { world, images: [first, ...others] } = state.phase
  if (first !== undefined) return `Reading ${first}${others.length ? ` and ${others.length} more` : ''}`
  return world === null ? 'Getting the maze ready' : `Getting the world ${world} ready`
})
</script>

<template>
  <p v-if="state.phase.name === 'loading'" class="loading clip" role="status">{{ loading }}</p>
  <section v-else-if="state.phase.name === 'missing'" class="trouble" role="alert">
    <h2>{{ several ? 'Some images cannot be read' : 'An image cannot be read' }}</h2>
    <p>A session does not start without {{ several ? 'them' : 'it' }}.</p>
    <ul class="trouble__images scroll">
      <li v-for="image in state.phase.images" :key="image.path">
        <span v-whole class="mono clip">{{ image.path }}</span>
        <span class="quiet">{{ image.reason }}</span>
      </li>
    </ul>
    <div class="trouble__foot">
      <Button kind="primary" @click="leave()">Back to the editor</Button>
      <Button kind="line" @click="walk!.start({ without: true })">Walk without {{ several ? 'them' : 'it' }}</Button>
    </div>
  </section>
  <section v-else-if="state.phase.name === 'broken'" class="trouble" role="alert">
    <h2>{{ walk?.session ? 'The walk had to stop' : 'Walk mode could not start' }}</h2>
    <p>{{ state.phase.message }}</p>
    <div class="trouble__foot"><Button kind="primary" @click="leave()">Back to the editor</Button></div>
  </section>
</template>

<style scoped>
.loading {
  position: absolute; left: 24px; right: 24px; top: calc(50% - 10px); text-align: center; color: var(--ink-3);
  animation: calm var(--slow) 350ms var(--ease) both;
}
@keyframes calm { from { opacity: 0; } }
.trouble {
  position: absolute; width: min(460px, calc(100% - 48px)); padding: 20px 24px; border: 1px solid var(--rule-firm);
  border-radius: var(--radius-l); background: var(--plate);
}
.trouble h2 { font: 400 var(--text-dialog)/32px var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.trouble__images { max-height: 220px; margin: 12px 0; border-top: 1px solid var(--rule); }
.trouble__images li { display: grid; padding: 6px 0; border-bottom: 1px solid var(--rule); color: var(--ink); line-height: 18px; }
.trouble__images .quiet { font-size: var(--text-label); }
.trouble__foot { display: flex; gap: 8px; margin-top: 16px; }
</style>
