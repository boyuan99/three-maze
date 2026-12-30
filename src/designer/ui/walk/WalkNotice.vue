<script setup lang="ts">
// One line at the foot of the picture for what an author has to know and may act on: the task has
// stopped, the session is over, the walker is stuck, a recording is running. Nothing to say, no line.
import { computed } from 'vue'
import { troubleText } from '../../walk/walker.ts'
import { vTip } from '../../../ui/tip.ts'
import { useWalk } from './useWalk.ts'

const { walk, state, reading, watch } = useWalk()

interface Notice {
  tone: 'plain' | 'bad' | 'warned'
  text: string
  acts: Array<{ label: string, run(): void }>
}
const again = { label: 'Begin again', run: () => walk.value!.restart() }
const notice = computed((): Notice | null => {
  const now = reading.value, { trouble, lost } = state
  if (state.phase.name !== 'walking' || !now) return null
  if (now.fault) return { tone: 'bad', text: `The task has stopped: ${now.fault}`, acts: [again] }
  if (state.leader === 'recording') {
    const text = `A replay, ${Math.round(100 * state.replayed)} % of it done. A key that moves takes over`
    return { tone: 'plain', text, acts: [] }
  }
  if (now.ended) {
    // What the task did last stays: a session on the rig ends like this too
    const left = now.dark ? '. The task leaves the screen black' : now.frozen ? '' : '. One can still walk about'
    const text = `The session is over: ${now.ended}${left}`
    return { tone: 'plain', text, acts: [{ label: 'Watch it again', run: () => watch() }, again] }
  }
  if (!trouble) return null
  const { session, walker } = walk.value!, what = troubleText(trouble)
  if (!lost) {
    // It goes on all the same: to another zone, or when the time of the state is over
    const { goal } = walker!, on = goal && 'zone' in goal && goal.zone !== trouble.zone ? ': it goes elsewhere' : ''
    return { tone: 'warned', text: `The walker ${what.replace(/^is /, 'was ')}${on}`, acts: [] }
  }
  const others = session!.zonesIn(state.world).length ? 'other ' : ''
  const idle = now.state ? `in ${now.state.name} the task waits for nothing an animal does` : `there is no ${others}zone to go to`
  return {
    tone: 'warned', text: `The walker ${what}${trouble.reason === 'nothing to do' ? `: ${idle}` : ''}`,
    acts: [
      ...state.canRepeat ? [{ label: 'This trial again', run: () => walk.value!.again() }] : [],
      { label: 'Walk yourself', run: () => walk.value!.send(null) },
    ],
  }
})
</script>

<template>
  <p v-if="notice" class="notice" :class="`is-${notice.tone}`" role="status">
    <span v-tip="{ text: notice.text, side: 'top' }" class="clip">{{ notice.text }}</span>
    <button v-for="{ label, run } in notice.acts" :key="label" type="button" class="link" @mousedown.prevent @click="run()">
      {{ label }}
    </button>
  </p>
</template>

<style scoped>
.notice {
  display: flex; align-items: center; gap: 16px; width: 100%; height: 32px; padding: 0 24px; border-top: 1px solid var(--rule);
  background: var(--plate); font-size: var(--text-label); color: var(--ink);
}
.notice.is-bad { background: var(--red-wash); color: var(--red); }
.notice.is-warned { background: var(--yellow-wash); color: var(--yellow); }
.notice .link { flex: none; font-weight: var(--medium); }
</style>
