import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, expect, test, vi } from 'vitest'
import type { Project } from '@/api/types'
import { apiError, json, mockApi } from '@/test/mockApi'
import { makeProject } from '@/test/fixtures'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ProjectPage } from './ProjectPage'

const emptyProject = makeProject()
const projectUrl = `/api/projects/${emptyProject.id}`
const codeUrl = `${projectUrl}/code`
const nameRule = 'Use 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit.'

function filesOf(mainPath: string, contents: Record<string, string>): Project['files'] {
  return Object.entries(contents).map(([path, content]) => ({ path, content, is_main: path === mainPath }))
}

const blink = makeProject({
  files: filesOf('blink.ino', {
    'blink.ino': 'void setup() {}',
    'config.h': '#define LED 13',
    'src/motor.cpp': '// motor',
    'src/motor.h': '// motor header',
  }),
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openCode(initial: Project = emptyProject) {
  const api = mockApi()
  api.on('GET', projectUrl, json(initial))
  api.on('GET', '/api/components', json({ components: [] }))
  api.on('GET', '/api/categories', json({ categories: [] }))
  renderWithProviders(<ProjectPage projectId={initial.id} />)
  await screen.findByRole('heading', { level: 1, name: initial.title })
  await userEvent.click(screen.getByRole('tab', { name: 'Code' }))
  return api
}

function tree() {
  return screen.getByRole('tree', { name: 'Files' })
}

function row(name: string | RegExp) {
  return within(tree()).getByRole('treeitem', { name })
}

function rowNames() {
  return within(tree()).getAllByRole('treeitem').map((item) => item.getAttribute('aria-label'))
}

function openFileTabs() {
  return within(screen.getByRole('tablist', { name: 'Open files' })).queryAllByRole('tab').map((tab) => tab.textContent)
}

function editor(path: string) {
  return screen.findByRole('textbox', { name: `Code in ${path}` })
}

async function nameIt(button: 'New file' | 'New folder', name: string, finish = '{Enter}') {
  await userEvent.click(screen.getByRole('button', { name: button }))
  await userEvent.type(screen.getByRole('textbox', { name: button === 'New file' ? 'File name' : 'Folder name' }), `${name}${finish}`)
}

async function chooseFromMenu(itemName: string, action: string) {
  await userEvent.click(within(row(new RegExp(`^${itemName}`))).getByRole('button', { name: `Actions for ${itemName}` }))
  await userEvent.click(await screen.findByRole('menuitem', { name: action }))
}

async function renameTo(newPath: string) {
  const box = screen.getByRole('textbox', { name: /^New path for / })
  await userEvent.clear(box)
  await userEvent.type(box, `${newPath}{Enter}`)
}

function stubDownloads() {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:tinkerbin-test')
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
  const downloads: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  })
  return { createObjectURL, downloads }
}

test('a project with no code offers a starter sketch, which opens unsaved as the main file', async () => {
  await openCode()
  expect(screen.getByRole('button', { name: 'New file' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Download folder' })).toBeDisabled()

  await userEvent.click(screen.getByRole('button', { name: 'Start with sketch.ino' }))
  expect(await editor('sketch.ino')).toHaveValue('void setup() {\n}\n\nvoid loop() {\n}\n')
  expect(rowNames()).toEqual(['sketch.ino, main file, unsaved changes'])
  expect(openFileTabs()).toEqual(['sketch.ino● (unsaved changes)'])
  expect(screen.getByRole('tab', { name: /^Code.*unsaved changes/ })).toBeInTheDocument()
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

test('opens the main file of a saved folder, with folders listed first', async () => {
  await openCode(blink)
  expect(await editor('blink.ino')).toHaveValue('void setup() {}')
  expect(rowNames()).toEqual(['src, folder', 'motor.cpp', 'motor.h', 'blink.ino, main file', 'config.h'])
  expect(row(/^src/)).toHaveAttribute('aria-expanded', 'true')
  expect(row('motor.h')).toHaveAttribute('aria-level', '2')
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()
})

test('adds a file by typing its name in the tree, and Escape adds nothing', async () => {
  await openCode(blink)
  await nameIt('New file', 'pins.h')
  expect(rowNames()).toContain('pins.h, unsaved changes')
  expect(await editor('pins.h')).toHaveValue('')
  expect(openFileTabs()).toEqual(['blink.ino', 'pins.h● (unsaved changes)'])

  await nameIt('New file', 'never.h', '{Escape}')
  expect(screen.queryByRole('textbox', { name: 'File name' })).not.toBeInTheDocument()
  expect(rowNames()).not.toContain('never.h, unsaved changes')
})

test('a typed path makes the folders it names, and a new file starts inside the selected folder', async () => {
  await openCode(blink)
  await nameIt('New file', 'lib/drivers/servo.h')
  expect(rowNames()).toEqual(expect.arrayContaining(['lib, folder', 'drivers, folder', 'servo.h, unsaved changes']))
  expect(await editor('lib/drivers/servo.h')).toBeInTheDocument()

  await userEvent.click(row(/^src/))
  await userEvent.click(screen.getByRole('button', { name: 'New file' }))
  expect(screen.getByRole('textbox', { name: 'File name' })).toHaveValue('src/')
})

test('explains a name that breaks a rule and keeps the field open', async () => {
  await openCode(blink)
  await nameIt('New file', 'Config.h')
  expect(screen.getByRole('alert')).toHaveTextContent('config.h already exists.')
  const box = screen.getByRole('textbox', { name: 'File name' })
  expect(box).toHaveValue('Config.h')
  expect(box).toBeInvalid()

  await userEvent.clear(box)
  await userEvent.type(box, 'bad name.h{Enter}')
  expect(screen.getByRole('alert')).toHaveTextContent(nameRule)
  await userEvent.clear(box)
  await userEvent.type(box, 'good.h{Enter}')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(rowNames()).toContain('good.h, unsaved changes')
})

test('an empty folder shows as empty and is not saved', async () => {
  const api = await openCode(blink)
  await nameIt('New folder', 'assets')
  expect(rowNames()).toContain('assets, empty folder')
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()

  fireEvent.change(await editor('blink.ino'), { target: { value: 'void loop() {}' } })
  api.on('PUT', codeUrl, json({ ...blink, version: 4 }))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  await waitFor(() => expect(api.calls('PUT', codeUrl)).toHaveLength(1))
  const sent = api.calls('PUT', codeUrl)[0].body as { files: { path: string }[] }
  expect(sent.files.map((file) => file.path).sort()).toEqual(['blink.ino', 'config.h', 'src/motor.cpp', 'src/motor.h'])
})

test('renames from the row menu and with F2, and a folder rename takes its open files along', async () => {
  await openCode(blink)
  await chooseFromMenu('config.h', 'Rename')
  expect(screen.getByRole('textbox', { name: 'New path for config.h' })).toHaveValue('config.h')
  await renameTo('settings.h')
  expect(rowNames()).toContain('settings.h, unsaved changes')
  expect(rowNames()).not.toContain('config.h')

  await userEvent.click(row('motor.h'))
  expect(openFileTabs()).toEqual(['blink.ino', 'motor.h'])
  await userEvent.click(row(/^src/))
  await userEvent.keyboard('{F2}')
  await renameTo('drivers')
  expect(rowNames()).toEqual(expect.arrayContaining(['drivers, folder', 'motor.cpp, unsaved changes', 'motor.h, unsaved changes']))
  expect(openFileTabs()).toEqual(['blink.ino', 'motor.h● (unsaved changes)'])
  await userEvent.click(within(screen.getByRole('tablist', { name: 'Open files' })).getByRole('tab', { name: /^motor\.h/ }))
  expect(await editor('drivers/motor.h')).toHaveValue('// motor header')
})

test('moves a file by renaming it to another path, but keeps the main file at the top level', async () => {
  await openCode(blink)
  await chooseFromMenu('config.h', 'Rename')
  await renameTo('src/config.h')
  expect(row(/^config\.h/)).toHaveAttribute('aria-level', '2')

  await chooseFromMenu('blink.ino', 'Rename')
  await renameTo('src/blink.ino')
  expect(screen.getByRole('alert')).toHaveTextContent('The main file stays at the top level. Set another main file first.')
})

test('sets another main file from the row menu', async () => {
  await openCode(blink)
  expect(within(row(/^src/)).queryByRole('button', { name: 'Actions for src' })).toBeInTheDocument()
  await chooseFromMenu('config.h', 'Set as main file')
  expect(rowNames()).toEqual(expect.arrayContaining(['blink.ino', 'config.h, main file']))
  expect(screen.getByRole('tab', { name: /^Code.*unsaved changes/ })).toBeInTheDocument()
})

async function answerDelete(question: string, button: string) {
  const dialog = await screen.findByRole('alertdialog', { name: question })
  await userEvent.click(within(dialog).getByRole('button', { name: button }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
}

test('asks before deleting, names how much goes with a folder, and closes its tabs', async () => {
  await openCode(blink)
  await userEvent.click(row('motor.h'))
  await chooseFromMenu('src', 'Delete')
  await answerDelete('Delete src and its 2 files?', 'Keep it')
  expect(rowNames()).toContain('motor.h')

  await userEvent.click(row(/^src/))
  await userEvent.keyboard('{Delete}')
  await answerDelete('Delete src and its 2 files?', 'Delete')
  expect(rowNames()).toEqual(['blink.ino, main file', 'config.h'])
  expect(openFileTabs()).toEqual(['blink.ino'])

  await userEvent.click(row(/^blink\.ino/))
  await userEvent.keyboard('{Delete}')
  await answerDelete('Delete blink.ino?', 'Delete')
  expect(rowNames()).toEqual(['config.h, main file'])
})

test('saves the whole folder at once, then shows it as saved', async () => {
  const api = await openCode(blink)
  fireEvent.change(await editor('blink.ino'), { target: { value: 'void loop() {}' } })
  await nameIt('New file', 'pins.h')
  const saved = makeProject({
    version: 4,
    files: filesOf('blink.ino', { 'blink.ino': 'void loop() {}', 'config.h': '#define LED 13', 'pins.h': '', 'src/motor.cpp': '// motor', 'src/motor.h': '// motor header' }),
  })
  api.on('PUT', codeUrl, json(saved))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))

  expect(await screen.findByText('Code saved')).toBeInTheDocument()
  expect(api.calls('PUT', codeUrl)[0].body).toEqual({
    files: [
      { path: 'blink.ino', content: 'void loop() {}' },
      { path: 'config.h', content: '#define LED 13' },
      { path: 'src/motor.cpp', content: '// motor' },
      { path: 'src/motor.h', content: '// motor header' },
      { path: 'pins.h', content: '' },
    ],
    main_path: 'blink.ino',
    from_ai_draft: false,
    version: 3,
  })
  expect(rowNames()).toEqual(['src, folder', 'motor.cpp', 'motor.h', 'blink.ino, main file', 'config.h', 'pins.h'])
  expect(openFileTabs()).toEqual(['blink.ino', 'pins.h'])
  expect(screen.getByRole('tab', { name: 'Code' })).toBeInTheDocument()
})

test('discarding puts the saved folder back and closes files that are gone', async () => {
  await openCode(blink)
  await nameIt('New file', 'pins.h')
  fireEvent.change(await editor('pins.h'), { target: { value: '#define A 1' } })
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(rowNames()).toEqual(['src, folder', 'motor.cpp', 'motor.h', 'blink.ino, main file', 'config.h'])
  expect(openFileTabs()).toEqual(['blink.ino'])
  expect(await editor('blink.ino')).toHaveValue('void setup() {}')
  expect(screen.getByRole('button', { name: 'Save code' })).toBeDisabled()
})

test('closing a tab keeps the file, and its unsaved text', async () => {
  await openCode(blink)
  await userEvent.click(row('config.h'))
  fireEvent.change(await editor('config.h'), { target: { value: '#define LED 2' } })
  await userEvent.click(screen.getByRole('button', { name: 'Close config.h' }))
  expect(openFileTabs()).toEqual(['blink.ino'])
  expect(await editor('blink.ino')).toBeInTheDocument()
  await userEvent.click(row(/^config\.h/))
  expect(await editor('config.h')).toHaveValue('#define LED 2')
})

test('names the file the server refuses, and keeps the text', async () => {
  const api = await openCode(blink)
  fireEvent.change(await editor('blink.ino'), { target: { value: 'int mine;' } })
  api.on('PUT', codeUrl, apiError(422, 'validation_failed', 'Some fields are not valid', {
    fields: { 'files[1].content': 'must be plain text', 'files[2].path': 'is already used by another file', files: 'must be at most 1 MiB in total' },
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('config.h: content must be plain text')
  expect(alert).toHaveTextContent('src/motor.cpp: path is already used by another file')
  expect(alert).toHaveTextContent('The files must be at most 1 MiB in total')
  expect(await editor('blink.ino')).toHaveValue('int mine;')
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

test('does not send a file that is too large, and keeps its text', async () => {
  const api = await openCode(blink)
  const tooLarge = 'é'.repeat(102401)
  fireEvent.change(await editor('blink.ino'), { target: { value: tooLarge } })
  await userEvent.click(screen.getByRole('button', { name: 'Save code' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('blink.ino is larger than 200 KiB.')
  expect(api.calls('PUT', codeUrl)).toHaveLength(0)
  expect(await editor('blink.ino')).toHaveValue(tooLarge)
})

test('downloads the folder in the editor as a zip named after the main file, and copies the open file', async () => {
  const writeText = vi.fn(async (_text: string) => undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const { createObjectURL, downloads } = stubDownloads()
  await openCode(blink)
  fireEvent.change(await editor('blink.ino'), { target: { value: '// café ⚡' } })

  await userEvent.click(screen.getByRole('button', { name: 'Copy blink.ino' }))
  expect(writeText).toHaveBeenCalledWith('// café ⚡')
  expect(screen.getByText('Copied blink.ino')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Download folder' }))
  expect(downloads).toEqual(['blink.zip'])
  const zip = unzipSync(new Uint8Array(await createObjectURL.mock.calls[0][0].arrayBuffer()))
  expect(Object.fromEntries(Object.entries(zip).map(([name, bytes]) => [name, strFromU8(bytes)]))).toEqual({
    'blink/blink.ino': '// café ⚡',
    'blink/config.h': '#define LED 13',
    'blink/src/motor.cpp': '// motor',
    'blink/src/motor.h': '// motor header',
  })
})

test('the tree works from the keyboard', async () => {
  await openCode(blink)
  row(/^src/).focus()
  await userEvent.keyboard('{ArrowLeft}')
  expect(row(/^src/)).toHaveAttribute('aria-expanded', 'false')
  expect(rowNames()).toEqual(['src, folder', 'blink.ino, main file', 'config.h'])
  await userEvent.keyboard('{ArrowRight}{ArrowDown}{ArrowDown}')
  expect(row('motor.h')).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(await editor('src/motor.h')).toBeInTheDocument()
})

test('says the code was AI-generated while that is so', async () => {
  await openCode(makeProject({ ...blink, code_from_ai_draft: true }))
  expect(screen.getByText(/AI-generated code/)).toBeInTheDocument()
})

test('deletes with Cmd+Backspace, which is the Delete key on a Mac keyboard', async () => {
  await openCode(blink)
  row('config.h').focus()
  await userEvent.keyboard('{Backspace}')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  await userEvent.keyboard('{Meta>}{Backspace}{/Meta}')
  await answerDelete('Delete config.h?', 'Delete')
  expect(rowNames()).not.toContain('config.h')
})

test("opens a row's menu from the keyboard and with a right click", async () => {
  await openCode(blink)
  row('config.h').focus()
  await userEvent.keyboard('{Shift>}{F10}{/Shift}')
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Set as main file' }))
  expect(rowNames()).toContain('config.h, main file')

  fireEvent.contextMenu(row('motor.h'))
  expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
})
