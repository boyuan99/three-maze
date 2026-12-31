// The three buttons that Windows draws over the right end of the bar in the program. The X does here what it does there.
import { createApp, h, ref } from 'vue'
import Icon from '../../src/ui/parts/Icon.vue'

export function drawSystemButtons(pressX: () => void, isClosed: () => boolean): void {
  const isGone = ref(false), box = { display: 'grid', placeItems: 'center' }
  const place = document.body.appendChild(document.createElement('div'))
  createApp(() => isGone.value
    ? h('div', { class: 'notebook', style: { position: 'fixed', inset: 0, zIndex: 200, ...box } }, h('p', [h('span', 'The window is closed. '), h('button', { class: 'link', 'data-key': 'open-window', 'onClick': () => location.reload() }, 'Open it again')]))
    : h('div', { style: { position: 'fixed', top: 0, right: 0, zIndex: 40, display: 'grid', gridTemplateColumns: 'repeat(3, 46px)', height: '43px', color: 'var(--ink-2)' } }, [
      h('span', { style: box }, h(Icon, { name: 'minus', size: 14 })), h('span', { style: box }, h(Icon, { name: 'square', size: 13 })),
      h('button', { 'type': 'button', 'style': { ...box, border: 0, background: 'none', color: 'inherit' }, 'aria-label': 'Close the window', 'data-key': 'close-window', 'onClick': pressX }, h(Icon, { name: 'x', size: 14 })),
    ])).mount(place)
  setInterval(() => { isGone.value = isClosed() }, 100)
}
