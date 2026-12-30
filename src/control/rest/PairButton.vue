<script setup lang="ts">
// The button of a maze without an experiment: it opens the list of the experiments with which it can run.
import { ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import Menu from '../../ui/parts/Menu.vue'
import { useControl } from '../control.ts'
import PressButton from '../parts/PressButton.vue'
import { useShelf } from './shelf.ts'

const { maze } = useControl().rest, { pairItems } = useShelf()
const button = ref<ComponentPublicInstance | null>(null), isOpen = ref(false)
</script>

<template>
  <PressButton ref="button" label="Pair with an experiment" kind="line" icon="link" :disabled="!maze?.config || !!maze.problem" data-key="pair" @press="isOpen = !isOpen" />
  <Menu v-if="isOpen && maze" :items="pairItems(maze)" :anchor="button!.$el" label="Experiments" align="end" @close="isOpen = false" />
</template>
