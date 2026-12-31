<script setup lang="ts">
// The list of keys, a dialog; the session goes on behind it. It closes by itself when an alarm begins (control.ts).
import { computed } from 'vue'
import { KEYS, keyList } from '../../console/keys.ts'
import Dialog from '../../ui/parts/Dialog.vue'
import Keys from '../../ui/parts/Keys.vue'
import { useControl } from '../control.ts'

const emit = defineEmits<{ close: [] }>()
const { session, isRehearsal } = useControl()
const groups = computed(() => keyList(session.value?.status.actions, isRehearsal.value))
/** The key that has opened it closes it */
const onKey = ({ key }: KeyboardEvent) => { if (key === KEYS.help) emit('close') }
</script>

<template>
  <Dialog title="Keys" lead="Those with Ctrl work everywhere, a letter alone only while you do not type. A key held down acts once." :width="760" @close="emit('close')">
    <div class="groups" data-first tabindex="-1" @keydown="onKey">
      <section v-for="{ title, lines } in groups" :key="title" class="group">
        <h3>{{ title }}</h3>
        <p v-for="[what, keys] in lines" :key="what"><span>{{ what }}</span><Keys :keys="keys" /></p>
      </section>
    </div>
  </Dialog>
</template>

<style scoped>
.groups { columns: 2; column-gap: 40px; outline: none; }
.group { padding-bottom: 14px; break-inside: avoid; }
.group h3 { border-bottom: 1px solid var(--rule-firm); font-weight: var(--semibold); line-height: 28px; color: var(--ink); }
.group p { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 28px; border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 18px; }
</style>
