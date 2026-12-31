<script setup lang="ts">
// Short messages over the middle of the page; they go by themselves. They stand above whatever is at
// the foot of the plate (the tray, the remark under the text: what names itself --foot), because that
// is where one reads on; over a dialog and over a walk they stand at the upper edge, clear of the
// buttons and of the figures. What went wrong is old news as soon as something goes well, and the other
// way round: an earlier 'Saved' beside 'It could not be saved' would be taken for true. A message that
// offers to take the last step back goes with the next step: its Undo would take that one back instead.
import { computed, watch } from 'vue'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import { breakable, withShortPath } from '../start/when.ts'
import { vTip } from '../../../ui/tip.ts'

const ui = useDesigner()
const isAtTop = computed(() => !!ui.bench.dialog || !!ui.question.value || ui.bench.screen === 'walk')
/** Where a file went, without the folders everybody knows; the tooltip has all of it. */
const whole = (text: string) => withShortPath(text) === text ? null : breakable(text)
watch(() => ui.messages.at(-1), (last) => {
  const isOld = { good: 'bad', bad: 'good', plain: null }[last?.tone ?? 'plain']
  for (const { id, tone, undo } of [...ui.messages]) if (tone === isOld && !(undo && tone === 'good')) ui.dismiss(id)
})
watch(ui.file, () => {
  for (const { id, undo, revision } of [...ui.messages]) if (undo && revision !== ui.model.doc.revision) ui.dismiss(id)
})
</script>

<template>
  <TransitionGroup tag="div" name="message" class="messages" :class="{ 'is-at-top': isAtTop }" role="status" aria-live="polite">
    <div v-for="message in ui.messages" :key="message.id" class="message" :class="`is-${message.tone}`">
      <Icon v-if="message.tone !== 'plain'" :name="message.tone === 'good' ? 'check' : 'warning-circle'" :size="14" />
      <span v-tip="whole(message.text)" class="message__text">{{ breakable(withShortPath(message.text)) }}</span>
      <button v-if="message.undo" type="button" class="link" @click="ui.run('undo'); ui.dismiss(message.id)">Undo</button>
      <IconButton icon="x" label="Close" :size="20" :icon-size="11" @click="ui.dismiss(message.id)" />
    </div>
  </TransitionGroup>
</template>

<style scoped>
.messages {
  position: fixed; z-index: 70; left: anchor(--foot center, 50%); bottom: calc(anchor(--foot top, 40px) + 12px); display: flex; flex-direction: column; align-items: center; gap: 6px;
  width: max-content; max-width: clamp(320px, anchor-size(--foot width, 664px) - 24px, 640px); transform: translateX(-50%); pointer-events: none;
}
/* The dialogs of the look editors are not in bench.dialog */
.messages.is-at-top, .notebook:has(> .veil > .dialog) > .messages { top: 8px; bottom: auto; }
.message {
  display: flex; align-items: center; gap: 8px; min-height: 32px; max-width: 100%; padding: 5px 6px 5px 12px; border: 1px solid var(--rule-firm); border-radius: var(--radius-m);
  background: var(--plate); color: var(--ink); box-shadow: var(--shadow); pointer-events: auto;
}
.message > :not(.message__text) { flex: none; }
.message__text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; min-width: 0; overflow: hidden; overflow-wrap: anywhere; text-wrap: pretty; }
.message.is-good .icon { color: var(--green); }
.message.is-bad .icon { color: var(--red); }
.message-enter-active, .message-leave-active { transition: opacity var(--quick) var(--ease), transform var(--slow) var(--ease); }
.message-enter-from, .message-leave-to { opacity: 0; transform: translateY(6px); }
</style>
