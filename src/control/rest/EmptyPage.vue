<script setup lang="ts">
// The page while there is no experiment at all: what one is, and where to begin.
import { useControl } from '../control.ts'
import ActButton from '../parts/ActButton.vue'
import PressButton from '../parts/PressButton.vue'
import Voice from '../parts/Voice.vue'
import { useSerialPort } from '../serial/port.ts'
import ListNews from './ListNews.vue'
import { useDrop } from './drop.ts'
import { useShelf } from './shelf.ts'

const control = useControl(), { voice, view } = control, port = useSerialPort(), { importMaze, openFolder } = useShelf()
useDrop()
</script>

<template>
  <!-- The water of the last session comes before everything, also if its file has gone since -->
  <Voice v-if="view.valveOpen" :tone="voice.tone" :text="voice.text" :why="voice.why" label="How it stands"><template #act><ActButton /></template></Voice>
  <ListNews />
  <section class="no-experiment">
    <h1 class="no-experiment__name" data-key="name" tabindex="-1">No experiment yet</h1>
    <p class="no-experiment__lead">An experiment is a Python file, and a maze to run it in. Both appear here by themselves as soon as they lie in their folders.</p>
    <ol class="steps">
      <li>
        <b>1</b><p><span class="steps__what">A maze</span> Build one in the scene designer, or import a file that you have.</p>
        <PressButton label="Scene designer" icon="arrow-square-out" kind="line" @press="control.openDesigner()" />
        <PressButton label="Import a maze" icon="arrow-square-in" kind="line" data-key="import" @press="importMaze()" />
      </li>
      <li>
        <b>2</b><p><span class="steps__what">An experiment</span> Put its file into the folder <span class="mono">experiments</span>. The files that came with three-maze are good to copy from.</p>
        <PressButton label="Open the folder" icon="folder-open" kind="line" data-key="folder experiments" @press="openFolder('experiments')" />
      </li>
      <li>
        <b>3</b><p><span class="steps__what">The device</span> Before the first animal, see whether the ball answers on {{ port.name }}.</p>
        <PressButton label="Serial monitor" kind="line" data-key="to serial" @press="control.goTo('serial')" />
      </li>
    </ol>
  </section>
</template>

<style scoped>
.no-experiment { width: min(820px, 100% - 2 * var(--edge)); margin: 7vh var(--edge) 0; }
.no-experiment__name { padding: 0 2px; font: 400 clamp(46px, 5vw, var(--text-title))/1.2 var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.no-experiment__name:focus-visible { outline: none; }
.no-experiment__lead { margin: 12px 0 28px; font-size: var(--text-lead); line-height: 23px; color: var(--ink-3); max-width: 62ch; text-wrap: pretty; }
.steps li { display: flex; align-items: center; gap: 8px; min-height: 64px; padding: 10px 0; border-top: 1px solid var(--rule-firm); }
.steps li:last-child { border-bottom: 1px solid var(--rule-firm); }
.steps li > b { flex: none; width: 28px; align-self: flex-start; font: var(--regular) var(--text-body)/21px var(--mono); color: var(--ink-3); }
.steps p { flex: 1; line-height: 21px; color: var(--ink-3); text-wrap: pretty; }
.steps__what { display: block; font-weight: var(--medium); color: var(--ink); }
.steps .mono { color: var(--ink-2); }
</style>
