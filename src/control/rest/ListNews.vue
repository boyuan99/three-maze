<script setup lang="ts">
// What there is to say over the list: files that could not be imported, what else an import has brought, the last change, which can be taken back, an
// experiment that the scene designer has saved elsewhere, and what could not be read or kept. Each stands in a line of its own until somebody closes it, or until it is no longer so.
import { fileOf } from '../../console/words.ts'
import { useLibraryStore } from '../../stores/library.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import { useShelf } from './shelf.ts'

defineProps<{ /** Only what could not be read or kept, for a list that is not that of the experiments */ warningsOnly?: boolean }>()
const { view, rest: { news }, isBusy } = useControl(), library = useLibraryStore(), { importMaze, chooseDesigns, addDesigns, undo, keepKeyboard } = useShelf()
const close = (what: 'trouble' | 'words' | 'change' | 'saved') => keepKeyboard(() => {
  if (what === 'trouble') view.trouble = null
  else news[what] = ''
})
</script>

<template>
  <p v-for="text in library.warnings" :key="text" class="news is-warned" role="status"><Icon name="warning" :size="15" /><span v-whole class="clamp">{{ text }}</span></p>
  <template v-if="!warningsOnly">
    <p v-if="view.trouble" class="news is-bad" role="alert" data-key="trouble">
      <Icon name="warning-octagon" :size="15" /><span v-whole class="clamp"><b>{{ view.trouble.file }}</b> {{ news.isManyLost ? 'are' : 'is' }} not on the list. {{ view.trouble.why }}</span>
      <button v-if="!isBusy" type="button" class="link" data-key="import again" @click="view.trouble.isDesign ? chooseDesigns() : importMaze()">Choose another file</button>
      <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-trouble" @click="close('trouble')" />
    </p>
    <p v-if="news.words" class="news is-warned" role="status" data-key="news">
      <Icon name="info" :size="15" /><span v-whole class="clamp">{{ news.words }}</span>
      <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-news" @click="close('words')" />
    </p>
    <p v-if="news.change" class="news" role="status" data-key="change">
      <Icon name="check" :size="15" /><span v-whole class="clamp">{{ news.change }}</span>
      <button type="button" class="link" data-key="undo" @click="undo()">Take it back</button>
      <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-change" @click="close('change')" />
    </p>
    <p v-if="news.saved" class="news" role="status" data-key="saved">
      <Icon name="arrow-square-out" :size="15" /><span v-whole class="clamp">The scene designer has saved <b>{{ fileOf(news.saved) }}</b>. It is not on the list.</span>
      <button type="button" class="link" data-key="add saved" @click="addDesigns([news.saved])">Put it there</button>
      <IconButton icon="x" label="Close" :size="22" :icon-size="12" data-key="close-saved" @click="close('saved')" />
    </p>
  </template>
</template>

<style scoped>
.news { display: flex; align-items: center; gap: 10px; flex: none; min-height: 34px; padding: 0 var(--edge); background: var(--wash); color: var(--ink); }
.news.is-bad { background: var(--red-wash); color: var(--red); }
.news.is-warned { background: var(--yellow-wash); color: var(--yellow); }
.news b { font-weight: var(--medium); }
.news .link { margin-left: 4px; }
.news .icon-button { margin-left: auto; color: inherit; }
</style>
