// Runs in the page (pictures.mjs --audit): text that is too faint for what lies under it, text that is cut off without a tooltip that tells it in
// full (v-whole), what sticks out of its place or of the window, and neighbours in a line that lie over each other. Gives sentences.
(() => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const parse = (text) => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = text
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = ([r, g, b, a], [x, y, z]) => [r * a + x * (1 - a), g * a + y * (1 - a), b * a + z * (1 - a), 1]
  const light = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
  const isSeen = (element) => { const { visibility, display } = getComputedStyle(element), { width, height } = element.getBoundingClientRect(); return visibility !== 'hidden' && display !== 'none' && width > 0 && height > 0 }
  const chain = (element) => { const list = []; for (let one = element; one; one = one.parentElement) list.push(one); return list }
  const groundOf = element => chain(element).reverse().reduce((colour, one) => {
    const { backgroundColor, opacity } = getComputedStyle(one), [r, g, b, a] = parse(backgroundColor)
    return a ? over([r, g, b, a * Number(opacity)], colour) : colour
  }, [255, 255, 255, 1])
  const nameOf = element => chain(element).slice(0, 3).map(one => one.getAttribute('class')?.split(' ')[0] || one.tagName.toLowerCase()).reverse().join(' > ')
  const words = element => element.innerText?.trim().replace(/\s+/g, ' ').slice(0, 50) ?? ''
  /** What it lies in: an element with display: contents has no box of its own */
  const placeOf = ({ parentElement: parent }) => getComputedStyle(parent).display === 'contents' ? placeOf(parent) : parent
  const found = new Set()

  const texts = document.createTreeWalker(document.querySelector('.control'), NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode.data.trim(), element = texts.currentNode.parentElement
    if (!text || !isSeen(element) || element.tagName === 'STYLE' || element.closest('.visually-hidden, .picture')) continue
    const style = getComputedStyle(element), opacity = chain(element).reduce((all, one) => all * Number(getComputedStyle(one).opacity), 1), under = groundOf(element)
    const [r, g, b, a] = parse(element instanceof SVGElement ? style.fill : style.color), value = contrast(over([r, g, b, a * opacity], under), under)
    // Of what cannot be used now it is enough that one sees it
    const isOff = element.closest(':disabled, [aria-disabled="true"], .is-disabled, .has-off') || element.closest('[data-deaf] :is(.step, .note), [data-writing] .step.is-letter')
    if (value < (isOff ? 3 : 4.5) - 0.02) found.add(`too faint, ${value.toFixed(1)} to 1: ${nameOf(element)} "${text.slice(0, 40)}"`)
  }
  for (const element of document.querySelectorAll('.control *')) {
    if (element instanceof SVGElement || !isSeen(element)) continue
    const { left, right } = element.getBoundingClientRect(), { overflowX, position, marginRight } = getComputedStyle(element), box = placeOf(element).getBoundingClientRect()
    const isCut = element.scrollWidth > element.clientWidth + 1 && ['hidden', 'clip', 'auto'].includes(overflowX) && words(element)
    // Where an ellipsis is, or lines are clamped, a tooltip is the way to read it: which of them have one the page does not say
    if (isCut && !element.closest('.clip, .clamp, .middle, .picture, .scroll, .cell__more') && !element.matches('input, .page, .control, .lower, .facts')) found.add(`cut off: ${nameOf(element)} "${words(element)}" (${element.scrollWidth} in ${element.clientWidth} px)`)
    if (right > innerWidth + 1 || left < -1) found.add(`beyond the window: ${nameOf(element)}, ${Math.round(left)} to ${Math.round(right)} px`)
    const hasText = [...element.childNodes].some(node => node.nodeType === 3 && node.data.trim())
    // With a margin below 0 it is meant to, as a button whose words end where the page does
    // Where nothing cuts them off, words that find no room run into what stands beside them
    if (hasText && overflowX === 'visible' && element.clientWidth && element.scrollWidth > element.clientWidth + 1) found.add(`has no room for its words: ${nameOf(element)} "${words(element)}" (${element.scrollWidth} in ${element.clientWidth} px)`)
    if (hasText && position === 'static' && parseFloat(marginRight) >= 0 && right > box.right + 1.5) found.add(`sticks out of its place by ${Math.round(right - box.right)} px: ${nameOf(element)} "${words(element)}"`)
  }
  for (const line of document.querySelectorAll('.voice__line, .facts, .line__row, .tabs, .band, .bar, .module__head, .module__aside, .step, .cell__label, .row, [data-line]')) {
    const parts = [...line.children].filter(isSeen).map(one => [one, one.getBoundingClientRect()]).filter(([, { width }]) => width > 1).sort((a, b) => a[1].left - b[1].left)
    for (let i = 1; i < parts.length; i++) {
      const [, a] = parts[i - 1], [one, b] = parts[i], shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (b.left < a.right - 1 && shared > 0.4 * Math.min(a.height, b.height)) found.add(`lies over its neighbour by ${Math.round(a.right - b.left)} px: ${nameOf(one)} "${words(one)}"`)
    }
  }
  return [...found]
})()
