<script setup lang="ts">
// Commands of src/designer/app/commands.ts as a row of small buttons, each with its name and its keys
// in the tooltip; one that does not apply now is grey.
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'

defineProps<{ ids: readonly string[] }>()
const ui = useDesigner()
</script>

<template>
  <div class="commands" role="group">
    <IconButton
      v-for="id in ids" :key="id" :icon="ui.command(id).icon ?? 'dot'" :label="ui.command(id).title" :keys="ui.command(id).keys?.[0]"
      :size="26" :disabled="!ui.can(id)" @click="ui.run(id)"
    />
  </div>
</template>

<style scoped>
.commands { display: flex; gap: 1px; }
.commands + .commands { margin-left: 8px; }
</style>
