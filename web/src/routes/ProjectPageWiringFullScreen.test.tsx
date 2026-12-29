import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

const project = makeProject({
  diagram: JSON.stringify({ version: 1, parts: [{ id: 'uno', type: 'wokwi-arduino-uno', left: 0, top: 0 }], connections: [] }),
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'fullscreenElement')
  Reflect.deleteProperty(document, 'exitFullscreen')
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen')
})

function browserFullScreenElement(element: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element })
  act(() => { document.dispatchEvent(new Event('fullscreenchange')) })
}

async function openEditor() {
  const api = mockApi()
  api.on('GET', `/api/projects/${project.id}`, json(project))
  api.on('GET', '/api/components', json({ components: [] }))
  renderWithProviders(<ProjectPage projectId={project.id} />)
  await userEvent.click(await screen.findByRole('tab', { name: /^Wiring/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Edit diagram' }))
  await screen.findByRole('group', { name: /^Editing: Wiring diagram/ })
}

function editor() {
  return screen.getByRole('dialog', { name: 'Edit wiring diagram' })
}

test('fills the screen with the tools and the canvas, and Escape in the browser puts it back', async () => {
  const request = vi.fn(() => Promise.resolve())
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request })
  await openEditor()
  expect(editor()).not.toHaveClass('inset-0')

  await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  expect(request).toHaveBeenCalledOnce()
  expect(editor()).toHaveClass('inset-0')
  expect(screen.getByRole('toolbar', { name: 'Diagram tools' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Close', hidden: true }).parentElement).toHaveClass('hidden')

  browserFullScreenElement(document.documentElement)
  browserFullScreenElement(null)
  expect(editor()).not.toHaveClass('inset-0')
  expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
})

test('fills the window where the browser has no full screen, and the button puts it back', async () => {
  await openEditor()
  await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  expect(editor()).toHaveClass('inset-0')

  await userEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
  expect(editor()).not.toHaveClass('inset-0')
})
