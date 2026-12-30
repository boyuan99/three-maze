<script setup lang="ts">
// Every key and what it does, and the mouse in the 3D view, to look up or to search.
import { computed, ref } from 'vue'
import { useDesigner } from '../context.ts'
import Dialog from '../../../ui/parts/Dialog.vue'
import Icon from '../../../ui/parts/Icon.vue'
import { findKeys, isMouse, keyGroups } from '../start/keys.ts'
import { keyParts } from '../../../ui/tip.ts'

const { bench } = useDesigner()
const query = ref('')
const all = keyGroups()
const groups = computed(() => findKeys(all, query.value))
</script>

<template>
  <Dialog title="Keyboard and mouse" :width="1000" :height="760" @close="bench.dialog = null">
    <template #lead>
      <label class="search">
        <Icon name="magnifying-glass" :size="14" />
        <input
          v-model="query" data-first class="search__field" placeholder="Find a key or what it does"
          aria-label="Find a key or what it does" spellcheck="false" autocomplete="off"
        >
      </label>
    </template>
    <div class="groups">
      <section v-for="group in groups" :key="group.title" class="group">
        <h3 class="group__title">{{ group.title }}</h3>
        <div v-for="line in group.lines" :key="line.title" class="line">
          <span class="line__title">{{ line.title }}</span>
          <span class="line__keys">
            <template v-for="(key, index) in line.keys" :key="key">
              <span v-if="index && !line.row" class="line__or">or</span>
              <template v-for="part in keyParts(key)" :key="part">
                <span v-if="isMouse(part)" class="line__mouse">{{ part }}</span><kbd v-else>{{ part }}</kbd>
              </template>
            </template>
          </span>
        </div>
      </section>
      <p v-if="!groups.length" class="none">No key does that. Every command, with a key or without, is in the list of Ctrl+K.</p>
    </div>
  </Dialog>
</template>

<style scoped>
.search {
  display: inline-flex; align-items: center; gap: 8px; width: 320px; height: 30px; margin-top: 6px; padding: 0 10px;
  border-radius: var(--radius-m); background: var(--wash); color: var(--ink-3); cursor: text;
}
.search:focus-within { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); }
.search__field { flex: 1; min-width: 0; color: var(--ink); outline: none; }
.search__field:focus-visible { outline: none; }
.groups { columns: 2; column-gap: 40px; padding-top: 4px; }
.group { break-inside: avoid-column; margin-bottom: 24px; }
.group__title { border-bottom: 1px solid var(--rule-firm); font-weight: var(--semibold); line-height: 28px; color: var(--ink); }
.line {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 28px;
  border-bottom: 1px solid var(--rule); break-inside: avoid;
}
.line__title { min-width: 0; font-size: var(--text-label); line-height: 18px; color: var(--ink-2); }
.line__keys { display: flex; align-items: center; justify-content: flex-end; gap: 3px; flex: none; }
.line__or, .line__mouse { font-size: var(--text-label); color: var(--ink-3); }
.line__or { padding: 0 4px; }
.line__mouse { color: var(--ink-2); }
.none { padding: 12px 0; color: var(--ink-3); }
</style>
