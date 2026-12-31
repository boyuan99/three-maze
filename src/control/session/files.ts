// The files of a session: shown in their folder, or their path taken along.
import { fileOf, lower } from '../../console/words.ts'
import { useShown } from './shown.ts'

export function useFiles() {
  const { tell } = useShown()
  return {
    async show(file: string): Promise<void> {
      if (!await window.electron?.showSessionFile?.(file)) tell(`${fileOf(file)} is not there now.`)
    },
    async copy(text: string, what: 'Path' | 'Command'): Promise<void> {
      const isCopied = await navigator.clipboard.writeText(text).then(() => true, () => false)
      tell(isCopied ? `${what} copied` : `The ${lower(what)} could not be copied`)
    },
  }
}
