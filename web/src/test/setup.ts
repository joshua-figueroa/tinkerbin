import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { createElement, type ChangeEvent } from 'react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
})

// Radix primitives (select, toggle group, dialog) use browser APIs that jsdom does not implement.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver ??= ResizeObserverStub

Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.setPointerCapture ??= () => {}
Element.prototype.releasePointerCapture ??= () => {}

// TanStack Router restores scroll position after navigating; jsdom only logs "not implemented".
window.scrollTo = () => {}

// CodeMirror measures text and lays out with APIs jsdom lacks, so tests edit code in a plain textarea.
vi.mock('@/components/project/CodeEditor', () => ({
  default: ({ path, content, disabled, onChange }: { path: string; content: string; disabled: boolean; onChange: (content: string) => void }) =>
    createElement('textarea', {
      'aria-label': `Code in ${path}`,
      value: content,
      disabled,
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => onChange(event.currentTarget.value),
    }),
}))
