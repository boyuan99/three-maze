<script setup lang="ts">
// The name of what the page is about, its one line in the serif. A long one is set smaller before it is cut in its middle.
// The keyboard goes here when a session begins or ends: nothing is pressed by a key that was still down.
import Middle from './Middle.vue'

defineProps<{ name: string }>()
</script>

<template>
  <h1 class="name" :class="{ 'is-long': name.length > 20, 'is-longer': name.length > 32 }" data-key="name" tabindex="-1"><Middle :text="name" /></h1>
</template>

<style scoped>
.name { display: flex; min-width: 0; padding: 0 2px; font: 400 calc(var(--voice) * 1.02)/1.2 var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.name.is-long { font-size: calc(var(--voice) * 0.86); }
.name.is-longer { font-size: calc(var(--voice) * 0.72); }
.name:focus-visible { outline: none; }
/* What can be done with it stands close behind it */
.name + :deep(.menu-button), .name + :deep(.icon-button) { margin-left: -10px; color: var(--ink-3); }
</style>
