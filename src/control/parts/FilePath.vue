<script setup lang="ts">
// A path, or the name of a file, that may break after every folder and every underscore. The places leave no sign in what
// somebody copies from the page.
import { computed } from 'vue'

const props = defineProps<{ path: string }>()
const pieces = computed(() => props.path.split(/(?<=[\\/_])/))
</script>

<template>
  <template v-for="(piece, i) in pieces" :key="i"><wbr v-if="i > 0">{{ piece }}</template>
</template>
