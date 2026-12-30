<script setup lang="ts">
// A name that gives way in its middle where it has no room: names of experiments differ at their ends (..._60_cm, ..._30_cm).
// A tooltip has all of it.
import { computed } from 'vue'
import { vWhole } from '../../ui/whole.ts'

const props = defineProps<{ text: string }>()
/** What is never cut, letters */
const TAIL = 13
const parts = computed(() => props.text.length > TAIL + 4 ? [props.text.slice(0, -TAIL), props.text.slice(-TAIL)] : null)
</script>

<template>
  <span v-if="parts" v-whole class="middle"><span class="middle__head">{{ parts[0] }}</span><span class="middle__tail">{{ parts[1] }}</span></span>
  <span v-else v-whole class="clip">{{ text }}</span>
</template>

<style scoped>
/* A title can have a space where it is parted */
.middle { display: flex; min-width: 0; white-space: pre; }
.middle__head { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.middle__tail { flex: none; }
</style>
