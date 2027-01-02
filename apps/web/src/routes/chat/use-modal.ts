import { useEffect, type RefObject } from 'react'

/** A dialog over the page while it is there: the keyboard stays in it, and is where it was when it goes. */
export function useModal(dialog: RefObject<HTMLDialogElement | null>): void {
  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    // The page beneath has keys of its own: Escape closes only this.
    const own = (event: Event) => event.stopPropagation()
    element?.addEventListener('keydown', own)
    return () => {
      element?.removeEventListener('keydown', own)
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [dialog])
}
/** For where there are no modal dialogs (tests). */
export const isPlainDialog = (): boolean =>
  typeof HTMLDialogElement.prototype.showModal !== 'function'
