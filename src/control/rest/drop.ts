// Files that somebody drops on the page of the experiments while no session is on it: experiments of the scene designer, which come on the list, and
// mazes, which are imported. Elsewhere the window refuses them (../attach.ts).
import { onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue'
import { useShelf } from './shelf.ts'

const hasFiles = ({ dataTransfer }: DragEvent): boolean => dataTransfer?.types.includes('Files') === true

/** In the setup of a component, as long as it is on the page */
export function useDrop(): void {
  const { importFiles } = useShelf()
  let listeners = new AbortController()
  function begin(): void {
    listeners.abort()
    listeners = new AbortController()
    // Before the window itself hears of it, which takes no file
    const how = { capture: true, signal: listeners.signal }
    window.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return
      event.preventDefault() // or the window would show the file in the place of this page
      event.dataTransfer!.dropEffect = 'copy'
    }, how)
    window.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      void importFiles(event.dataTransfer!.files)
    }, how)
  }
  const end = () => listeners.abort()
  onMounted(begin)
  onActivated(begin)
  onDeactivated(end)
  onBeforeUnmount(end)
}
