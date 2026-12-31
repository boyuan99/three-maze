<script setup lang="ts">
// The middle of the Task workspace while the experiment has no task: what a task is, and a few to
// begin with, made from the zones of the world.
import { computed, ref } from 'vue'
import { ensureTask, setTask } from '../../task/edit.ts'
import { startersFor } from '../../task/starters.ts'
import type { Starter } from '../../task/starters.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import { drawSeed } from './actions.ts'
import MiniGraph from './MiniGraph.vue'
import { useTask } from './store.ts'

const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const seed = ref(drawSeed())
const world = computed(() => ui.file.value.worlds[ui.file.value.initialWorld]!)
const starters = computed(() => startersFor(world.value, seed.value))
const zones = computed(() => Object.keys(world.value.zones ?? {}).length)

function begin(starter: Starter): void {
  if (!starter.task) return
  store.choose(null)
  edit.apply(starter.title, draft => setTask(draft, starter.task))
}
/** One without a task gets one with an empty state. */
const beginEmpty = () => edit.apply('Begin a task', (draft) => { ensureTask(draft) })
function drawZone(): void {
  ui.model.doc.enter(ui.file.value.initialWorld)
  ui.bench.workspace = 'world'
  ui.bench.tool = 'zone'
}
</script>

<template>
  <div class="start scroll">
    <div v-if="ui.bench.unreadable" class="start__page">
      <h2 class="start__title">The text of this file cannot be read</h2>
      <p class="start__lead">So nobody can tell yet which task it has. What is wrong is marked in the text; the task is shown here as soon
        as that is put right.</p>
      <div class="start__foot">
        <Button icon="arrow-right" @click="ui.bench.workspace = 'file'">Go to the text</Button>
      </div>
    </div>
    <div v-else class="start__page">
      <h2 class="start__title">This experiment has no task yet</h2>
      <p class="start__lead">
        A task says what happens while the animal runs: when it gets a reward, when a trial ends, when the display goes black.
        It is made of states; what the animal does, and timers, take it from one to the next.
      </p>
      <ul class="starters">
        <li v-for="starter in starters" :key="starter.id">
          <button type="button" class="starter" :disabled="!starter.task" @click="begin(starter)">
            <span class="starter__picture">
              <MiniGraph v-if="starter.task" :task="starter.task" />
              <Icon v-else name="selection" :size="22" />
            </span>
            <span class="starter__words">
              <span class="starter__title">{{ starter.title }}</span>
              <span class="starter__help">{{ starter.help }}</span>
              <span v-if="starter.needs" class="starter__needs">Needs {{ starter.needs }}</span>
            </span>
            <Icon v-if="starter.task" name="arrow-right" class="starter__go" />
          </button>
        </li>
      </ul>
      <div class="start__foot">
        <Button icon="plus" @click="beginEmpty">Begin with one empty state</Button>
        <Button v-if="zones < 2" icon="selection-plus" @click="drawZone">Draw a zone in the world</Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.start { position: absolute; inset: 0; display: grid; justify-items: center; align-items: center; padding: 40px; }
.start__page { width: 100%; max-width: 680px; }
.start__title {
  font-size: var(--text-world); font-weight: var(--semibold); line-height: 24px; letter-spacing: -0.01em; color: var(--ink);
}
.start__lead { margin-top: 6px; max-width: 66ch; color: var(--ink-3); }
.starters { margin-top: 24px; border-top: 1px solid var(--ink); }
.starter {
  display: flex; align-items: center; gap: 24px; width: 100%; padding: 12px 8px 12px 0; border-bottom: 1px solid var(--rule);
  text-align: left; outline-offset: -2px; transition: background-color var(--quick) var(--ease);
}
.starter:not(:disabled):hover { background: var(--wash); }
.starter__picture { display: grid; place-items: center; flex: none; width: 132px; height: 76px; color: var(--tick); }
.starter__words { flex: 1; min-width: 0; }
.starter__title {
  display: block; font-size: var(--text-lead); font-weight: var(--semibold); letter-spacing: -0.01em; color: var(--ink);
}
.starter__help { display: block; margin-top: 2px; line-height: 19px; color: var(--ink-3); }
.starter__needs { display: block; margin-top: 2px; font-size: var(--text-label); color: var(--yellow); }
.starter:disabled .starter__title { color: var(--ink-3); }
.starter__go { flex: none; color: var(--tick); transition: transform var(--quick) var(--ease), color var(--quick) var(--ease); }
.starter:hover .starter__go { transform: translateX(3px); color: var(--ink); }
.start__foot { display: flex; gap: 4px; margin: 16px 0 0 -9px; }
</style>
