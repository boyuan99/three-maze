<script setup lang="ts">
// What belongs to an open list and stands at the right end of the titles above it, such as its search: <TabTools><FindField ... /></TabTools>
import { inject } from 'vue'
import { TAB_TOOLS } from './tabTools.ts'

const place = inject(TAB_TOOLS)
</script>

<template>
  <Teleport v-if="place" :to="place"><slot /></Teleport>
</template>
