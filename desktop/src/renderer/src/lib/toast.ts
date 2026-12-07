// One transient message over the whole window. Download results are reachable
// from the timeline, the artifacts view and the workspace panel, which have no
// shared toast surface of their own; this lives above all of them and reuses
// the artifacts view's toast styling.
const TOAST_ID = 'app-toast'
const TOAST_MS = 3200
let hideTimer: ReturnType<typeof setTimeout> | undefined

export function showToast(text: string): void {
  if (!text || typeof document === 'undefined') return
  let el = document.getElementById(TOAST_ID)
  if (!el) {
    el = document.createElement('div')
    el.id = TOAST_ID
    document.body.appendChild(el)
  }
  el.className = 'art-toast show'
  el.style.position = 'fixed'
  el.style.zIndex = '70'
  el.textContent = text
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideTimer = undefined
    el?.classList.remove('show')
  }, TOAST_MS)
}
