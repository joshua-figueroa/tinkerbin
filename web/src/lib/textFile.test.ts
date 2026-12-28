import { afterEach, expect, test, vi } from 'vitest'
import { copyText } from './textFile'

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'execCommand')
})

function withoutClipboardApi() {
  // What a browser gives a page served over plain http:// from another machine.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
}

test('uses the clipboard API where the browser offers it', async () => {
  const writeText = vi.fn(async (_text: string) => undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  await copyText('void loop() {}')
  expect(writeText).toHaveBeenCalledWith('void loop() {}')
})

test('falls back to select-and-copy on a page without the clipboard API, and cleans up', async () => {
  withoutClipboardApi()
  let selected = ''
  const execCommand = vi.fn(() => {
    selected = (document.activeElement as HTMLTextAreaElement | null)?.value ?? ''
    return true
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
  await copyText('{"version": 1}')
  expect(execCommand).toHaveBeenCalledWith('copy')
  expect(selected).toBe('{"version": 1}')
  expect(document.querySelector('textarea')).toBeNull()
})

test('rejects when the fallback is refused too', async () => {
  withoutClipboardApi()
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false })
  await expect(copyText('x')).rejects.toThrow('The browser refused to copy')
  expect(document.querySelector('textarea')).toBeNull()
})
