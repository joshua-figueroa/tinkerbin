/** Saves text as a file through the browser's download, without a round trip to the server. */
export function downloadTextFile(filename: string, text: string, mimeType: string): void {
  downloadBlob(filename, new Blob([text], { type: mimeType }))
}

export function downloadBytes(filename: string, bytes: Uint8Array, mimeType: string): void {
  // Copied, because a Blob does not take bytes that might sit in shared memory.
  downloadBlob(filename, new Blob([bytes.slice()], { type: mimeType }))
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/**
 * Copies text to the clipboard. Browsers only offer the clipboard API on HTTPS and localhost, and
 * a self-hosted install is often reached at a plain http:// address on the home network, so this
 * falls back to the older select-and-copy command there. Rejects when neither works.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text)
    return
  }
  const holder = document.createElement('textarea')
  holder.value = text
  holder.setAttribute('readonly', '')
  holder.style.position = 'fixed'
  holder.style.opacity = '0'
  const focusedBefore = document.activeElement
  document.body.append(holder)
  holder.focus()
  holder.select()
  try {
    // Deprecated, but it is the only way to copy on a page that is not a secure context.
    if (!document.execCommand('copy')) throw new Error('The browser refused to copy')
  } finally {
    holder.remove()
    // Hand the keyboard focus back to the button that was pressed.
    if (focusedBefore instanceof HTMLElement) focusedBefore.focus()
  }
}
