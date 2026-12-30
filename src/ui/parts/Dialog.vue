<script setup lang="ts">
// A sheet over the page: a title in the serif, what it asks for, and what one can do at its foot.
// Escape closes it and Ctrl+Enter presses its primary button; a press beside it does nothing, so that nothing
// typed is lost by a slip. It has the focus while it is open (../focus.ts).
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { keepTab, usePanel } from '../focus.ts'
import IconButton from './IconButton.vue'

const props = withDefaults(defineProps<{
  title: string
  /** One sentence under the title. */
  lead?: string
  width?: number
  /** Fixed height, for a dialog whose content changes; otherwise as high as it needs. */
  height?: number
}>(), { lead: '', width: 560, height: 0 })
const emit = defineEmits<{ close: [] }>()

const id = useId()
const sheet = ref<HTMLElement | null>(null)
const { takeFocus } = usePanel(() => sheet.value, onKey)

function onKey(event: KeyboardEvent): void {
  // Shortcuts of the page do not work through a dialog
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.repeat) {
    event.preventDefault()
    sheet.value?.querySelector<HTMLElement>('.dialog__foot .is-primary')?.click()
  } else if (event.key === 'Tab' && sheet.value) keepTab(sheet.value, event)
}

/**
 * Its upper edge, px, or null: in the middle of the window. There it opens, and there its upper edge stays when what
 * is in it gets longer or shorter, as far as there is room below: a word that was pressed is still under the pointer.
 */
const top = ref<number | null>(null)
/** As far from the edges of the window as the greatest height leaves it. */
const EDGE = 32
function stay(): void {
  const { value: el } = sheet
  if (el) top.value = Math.max(EDGE, Math.min(top.value ?? el.offsetTop, innerHeight - EDGE - el.offsetHeight))
}
const observer = new ResizeObserver(stay)
/** In a window of another size it is in the middle again. */
async function centre(): Promise<void> {
  top.value = null
  await nextTick()
  stay()
}
onMounted(async () => {
  addEventListener('resize', centre)
  await nextTick()
  takeFocus()
  if (sheet.value) observer.observe(sheet.value)
})
onBeforeUnmount(() => {
  removeEventListener('resize', centre)
  observer.disconnect()
})
</script>

<template>
  <Teleport to=".notebook">
    <div class="veil" @keydown="onKey" @mousedown.self.prevent>
      <section
        ref="sheet" class="dialog" role="dialog" aria-modal="true" :aria-labelledby="`${id}-title`" :aria-describedby="lead ? `${id}-lead` : undefined" tabindex="-1"
        :style="{
          width: `${width}px`, ...height ? { height: `min(${height}px, calc(100vh - 64px))` } : {},
          ...top === null ? {} : { alignSelf: 'start', marginTop: `${top}px` },
        }"
      >
        <header class="dialog__head">
          <div>
            <h2 :id="`${id}-title`" class="dialog__title">{{ title }}</h2>
            <p v-if="lead || $slots.lead" :id="`${id}-lead`" class="dialog__lead"><slot name="lead">{{ lead }}</slot></p>
          </div>
          <IconButton icon="x" label="Close" keys="Escape" class="dialog__close" @click="emit('close')" />
        </header>
        <div class="dialog__body scroll"><slot /></div>
        <!-- What comes of it: in view while the rest scrolls in a low window -->
        <div v-if="$slots.result" class="dialog__result"><slot name="result" /></div>
        <footer v-if="$slots.foot" class="dialog__foot"><slot name="foot" /></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.veil { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; background: var(--veil); animation: veil var(--quick) var(--ease); }
.dialog {
  display: flex; flex-direction: column; max-width: calc(100vw - 32px); max-height: calc(100vh - 64px); border: 1px solid var(--rule-firm); border-radius: var(--radius-l);
  background: var(--plate); box-shadow: var(--shadow); outline: none; animation: rise var(--slow) var(--ease);
}
@keyframes veil { from { opacity: 0; } }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
.dialog__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; flex: none; padding: 20px 16px 12px 24px; }
.dialog__title { font: 400 var(--text-dialog)/32px var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.dialog__lead { margin-top: 2px; color: var(--ink-3); max-width: 64ch; }
.dialog__body { flex: 1; min-height: 0; padding: 4px 24px 20px; }
.dialog__result { flex: none; padding: 0 24px; }
.dialog__foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; padding: 12px 24px; border-top: 1px solid var(--rule); }
</style>
