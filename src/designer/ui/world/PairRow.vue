<script setup lang="ts">
// A ruled row with two numbers that belong together: x and z, from and to.
import Row from '../../../ui/parts/Row.vue'

defineProps<{ label: string, tip?: string }>()
</script>

<template>
  <Row :label="label" :tip="tip" class="pair"><slot /></Row>
</template>

<style scoped>
.pair :deep(.row__label) { width: 60px; }
.pair :deep(.row__value) { gap: 14px; }
.pair :deep(.number) { flex: none; }
.pair :deep(.number__field) { min-width: 66px; }
.pair :deep(.number.is-typing) { width: 66px; }
.pair :deep(.number.is-typing:last-child) { width: 91px; }
</style>
