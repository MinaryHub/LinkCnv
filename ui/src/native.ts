/** Bridge to the Android app (apps/android). Absent in a browser and in the desktop app. */
type Native = { saveFile: (name: string, text: string) => void; print: () => void; chooseDevice: () => void }
export const native = (window as unknown as { LinkCnvApp?: Native }).LinkCnvApp

export const printPage = () => (native ? native.print() : window.print())

export function saveFile(name: string, text: string) {
  if (native) return native.saveFile(name, text)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const el = document.createElement('a')
  el.href = url; el.download = name; el.click()
  URL.revokeObjectURL(url)
}
