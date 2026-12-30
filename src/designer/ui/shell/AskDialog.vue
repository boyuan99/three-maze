<script setup lang="ts">
// Asks something before going on (ui.ask() in ../context.ts).
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'

const { question } = useDesigner()
</script>

<template>
  <Dialog v-if="question" :title="question.title" :width="460" @close="question.answer(null)">
    <p class="ask__text">{{ question.text }}</p>
    <template #foot>
      <Button
        v-for="(answer, index) in question.answers" :key="answer.value" :kind="index === question.answers.length - 1 ? 'primary' : answer.danger ? 'danger' : 'plain'"
        :data-first="index === question.answers.length - 1 ? '' : undefined" @click="question.answer(answer.value)"
      >
        {{ answer.label }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.ask__text { line-height: 21px; color: var(--ink-2); }
</style>
