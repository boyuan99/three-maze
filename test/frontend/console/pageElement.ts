/** An element of a page as the views of a maze use it (src/console/mazeView.ts), for tests in Node */
export class PageElement extends EventTarget {
  style: Record<string, string> = {}
  className = ''
  textContent = ''
  children: PageElement[] = []
  parent: PageElement | null = null
  listeners = 0
  width = 300
  height = 150
  clientWidth = 0
  clientHeight = 0
  append(...added: PageElement[]) {
    this.children.push(...added)
    for (const child of added) child.parent = this
  }
  setPointerCapture() {}
  remove() { this.parent!.children = this.parent!.children.filter(child => child !== this) }
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    this.listeners++
    super.addEventListener(...args)
  }
  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) {
    this.listeners--
    super.removeEventListener(...args)
  }
}
