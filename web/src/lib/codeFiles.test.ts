import { describe, expect, test } from 'vitest'
import {
  addFile, addFolder, buildTree, deletePath, folderProblem, movedPath, movePath, sameFolder, setContent, setMainFile,
  type CodeFolder, type CodeTreeNode, type FolderChange,
} from './codeFiles'

const nameRule = 'Use 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit.'
const mainFileRule = 'The main file stays at the top level. Set another main file first.'
const empty: CodeFolder = { files: [], mainPath: '', emptyFolders: [] }

function folderOf(mainPath: string, ...paths: string[]): CodeFolder {
  return { files: paths.map((path) => ({ path, content: `// ${path}` })), mainPath, emptyFolders: [] }
}

function changed(change: FolderChange): CodeFolder {
  if (!change.ok) throw new Error(`refused: ${change.problem}`)
  return change.folder
}

function problem(change: FolderChange): string {
  return change.ok ? 'accepted' : change.problem
}

function paths(folder: CodeFolder): string[] {
  return folder.files.map((file) => file.path).sort()
}

function outline(nodes: CodeTreeNode[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${'  '.repeat(depth)}${node.name}${node.kind === 'folder' ? '/' : ''}`,
    ...(node.kind === 'folder' ? outline(node.children, depth + 1) : []),
  ])
}

describe('buildTree', () => {
  test('lists folders before files, each from A to Z, and shows empty folders', () => {
    const folder = { ...folderOf('sketch.ino', 'sketch.ino', 'src/motor.h', 'Config.h', 'src/drivers/a.cpp', 'lib/z.h'), emptyFolders: ['assets'] }
    expect(outline(buildTree(folder))).toEqual([
      'assets/', 'lib/', '  z.h', 'src/', '  drivers/', '    a.cpp', '  motor.h', 'Config.h', 'sketch.ino',
    ])
  })

  test('gives each node its full path', () => {
    const [src] = buildTree(folderOf('', 'src/drivers/a.cpp'))
    expect(src).toMatchObject({ kind: 'folder', path: 'src', children: [{ kind: 'folder', path: 'src/drivers', children: [{ kind: 'file', path: 'src/drivers/a.cpp' }] }] })
  })
})

describe('addFile', () => {
  test('makes the first top-level file the main file', () => {
    const folder = changed(addFile(empty, 'blink.ino', 'void loop() {}'))
    expect(folder).toEqual({ files: [{ path: 'blink.ino', content: 'void loop() {}' }], mainPath: 'blink.ino', emptyFolders: [] })
    expect(changed(addFile(folder, 'config.h')).mainPath).toBe('blink.ino')
  })

  test('leaves a folder with only nested files without a main file', () => {
    const nested = changed(addFile(empty, 'src/motor.h'))
    expect(nested.mainPath).toBe('')
    expect(changed(addFile(nested, 'blink.ino')).mainPath).toBe('blink.ino')
  })

  test('fills an empty folder, which then stops being listed as empty', () => {
    const folder = changed(addFolder(folderOf('a.ino', 'a.ino'), 'src/drivers'))
    expect(folder.emptyFolders).toEqual(['src/drivers'])
    expect(changed(addFile(folder, 'src/drivers/a.h')).emptyFolders).toEqual([])
  })

  test.each([
    ['', nameRule], ['.hidden', nameRule], ['../x', nameRule], ['/x', nameRule], ['a//b', nameRule], ['a\\b', nameRule],
    ['has space.h', nameRule], ['a'.repeat(65), nameRule], ['a/b/c/d/e.h', 'Use at most 4 levels.'],
    ['Config.h', 'config.h already exists.'], ['config.h', 'config.h already exists.'],
    ['src', 'src already exists.'], ['SRC', 'src already exists.'], ['config.h/x.h', 'config.h already exists.'],
  ])('refuses the path %j', (path, wanted) => {
    expect(problem(addFile(folderOf('config.h', 'config.h', 'src/motor.h'), path))).toBe(wanted)
  })

  test('accepts four levels and a name of 64 characters', () => {
    expect(addFile(empty, `a/b/c/${'d'.repeat(64)}`).ok).toBe(true)
  })

  test('refuses a fifty-first file', () => {
    const full = folderOf('f0.h', ...Array.from({ length: 50 }, (_, index) => `f${index}.h`))
    expect(problem(addFile(full, 'one-more.h'))).toBe('A project can hold at most 50 files.')
  })
})

describe('addFolder', () => {
  test.each([
    ['src', 'src already exists.'], ['a.ino', 'a.ino already exists.'], ['Assets', 'assets already exists.'],
    ['a/b/c/d', 'Use at most 4 levels.'], ['.git', nameRule],
  ])('refuses the path %j', (path, wanted) => {
    const folder = { ...folderOf('a.ino', 'a.ino', 'src/motor.h'), emptyFolders: ['assets'] }
    expect(problem(addFolder(folder, path))).toBe(wanted)
  })
})

describe('movePath', () => {
  const folder = folderOf('sketch.ino', 'sketch.ino', 'config.h', 'src/motor.h', 'src/drivers/a.cpp')

  test('renames a file and keeps its content', () => {
    const renamed = changed(movePath(folder, 'config.h', 'settings.h'))
    expect(paths(renamed)).toEqual(['settings.h', 'sketch.ino', 'src/drivers/a.cpp', 'src/motor.h'])
    expect(renamed.files.find((file) => file.path === 'settings.h')?.content).toBe('// config.h')
  })

  test('renames a file by case only, because it is the same file', () => {
    expect(paths(changed(movePath(folder, 'config.h', 'Config.h')))).toContain('Config.h')
  })

  test('refuses to rename onto another file, whatever the case', () => {
    expect(problem(movePath(folder, 'config.h', 'Sketch.ino'))).toBe('sketch.ino already exists.')
    expect(problem(movePath(folder, 'config.h', 'src'))).toBe('src already exists.')
  })

  test('moves a file into a folder by its new path', () => {
    expect(paths(changed(movePath(folder, 'config.h', 'src/config.h')))).toContain('src/config.h')
  })

  test('follows the main file when it is renamed at the top level', () => {
    expect(changed(movePath(folder, 'sketch.ino', 'rover.ino')).mainPath).toBe('rover.ino')
  })

  test('refuses to move the main file into a folder', () => {
    expect(problem(movePath(folder, 'sketch.ino', 'src/sketch.ino'))).toBe(mainFileRule)
  })

  test('makes a file the main file when it reaches the top level and there is none', () => {
    const nested = folderOf('', 'src/motor.h', 'src/main.ino')
    expect(changed(movePath(nested, 'src/main.ino', 'main.ino')).mainPath).toBe('main.ino')
    expect(changed(movePath(folder, 'src/motor.h', 'motor.h')).mainPath).toBe('sketch.ino')
  })

  test('moves every file of a folder, and the empty folders inside it', () => {
    const moved = changed(movePath({ ...folder, emptyFolders: ['src/empty', 'other'] }, 'src', 'lib/core'))
    expect(paths(moved)).toEqual(['config.h', 'lib/core/drivers/a.cpp', 'lib/core/motor.h', 'sketch.ino'])
    expect(moved.emptyFolders).toEqual(['lib/core/empty', 'other'])
  })

  test('renames an empty folder', () => {
    const withEmpty = { ...folder, emptyFolders: ['assets'] }
    expect(changed(movePath(withEmpty, 'assets', 'images')).emptyFolders).toEqual(['images'])
  })

  test('renames a folder by case only', () => {
    expect(paths(changed(movePath(folder, 'src', 'Src')))).toContain('Src/motor.h')
  })

  test('refuses a folder move that clashes or goes too deep', () => {
    const withLib = changed(addFile(folder, 'lib/z.h'))
    expect(problem(movePath(withLib, 'src', 'LIB'))).toBe('lib already exists.')
    expect(problem(movePath(withLib, 'src', 'config.h'))).toBe('config.h already exists.')
    expect(problem(movePath(folder, 'src', 'a/b/src'))).toBe('Use at most 4 levels.')
    expect(problem(movePath(folder, 'src', 'bad name'))).toBe(nameRule)
  })

  test('leaves the folder alone when nothing moves', () => {
    expect(changed(movePath(folder, 'config.h', 'config.h'))).toEqual(folder)
  })
})

describe('deletePath', () => {
  const folder = folderOf('sketch.ino', 'sketch.ino', 'config.h', 'src/motor.h', 'src/drivers/a.cpp')

  test('removes a file', () => {
    expect(paths(deletePath(folder, 'config.h'))).toEqual(['sketch.ino', 'src/drivers/a.cpp', 'src/motor.h'])
  })

  test('removes a folder with everything in it', () => {
    const withEmpty = { ...folder, emptyFolders: ['src/empty', 'assets'] }
    const removed = deletePath(withEmpty, 'src')
    expect(paths(removed)).toEqual(['config.h', 'sketch.ino'])
    expect(removed.emptyFolders).toEqual(['assets'])
  })

  test('does not remove a neighbour whose name starts the same way', () => {
    expect(paths(deletePath(folderOf('a.ino', 'a.ino', 'src/x.h', 'src2/y.h'), 'src'))).toEqual(['a.ino', 'src2/y.h'])
  })

  test('picks the first top-level file as the main file when the main one goes', () => {
    expect(deletePath(folderOf('sketch.ino', 'sketch.ino', 'zeta.h', 'src/a.h', 'alpha.h'), 'sketch.ino').mainPath).toBe('alpha.h')
    expect(deletePath(folderOf('sketch.ino', 'sketch.ino', 'src/a.h'), 'sketch.ino').mainPath).toBe('')
  })
})

describe('setMainFile', () => {
  const folder = folderOf('sketch.ino', 'sketch.ino', 'main.py', 'src/a.ino')

  test('accepts any top-level file', () => {
    expect(changed(setMainFile(folder, 'main.py')).mainPath).toBe('main.py')
  })

  test('refuses a file in a folder or one that does not exist', () => {
    expect(setMainFile(folder, 'src/a.ino').ok).toBe(false)
    expect(setMainFile(folder, 'missing.ino').ok).toBe(false)
  })
})

test('setContent changes one file', () => {
  const folder = setContent(folderOf('a.ino', 'a.ino', 'b.h'), 'b.h', 'new')
  expect(folder.files).toEqual([{ path: 'a.ino', content: '// a.ino' }, { path: 'b.h', content: 'new' }])
})

describe('sameFolder', () => {
  const folder = folderOf('a.ino', 'a.ino', 'src/b.h')

  test('ignores the order of files and empty folders', () => {
    expect(sameFolder(folder, { files: [...folder.files].reverse(), mainPath: 'a.ino', emptyFolders: ['assets'] })).toBe(true)
  })

  test('sees a change of content, path, main file or number of files', () => {
    expect(sameFolder(folder, setContent(folder, 'src/b.h', 'x'))).toBe(false)
    expect(sameFolder(folder, changed(movePath(folder, 'src/b.h', 'src/B.h')))).toBe(false)
    expect(sameFolder(folder, changed(addFile(folder, 'c.h')))).toBe(false)
    expect(sameFolder(folderOf('a.ino', 'a.ino', 'b.ino'), folderOf('b.ino', 'a.ino', 'b.ino'))).toBe(false)
  })
})

test('movedPath says where an open file ends up', () => {
  expect(movedPath('src/a.h', 'src', 'drivers')).toBe('drivers/a.h')
  expect(movedPath('src/a.h', 'src/a.h', 'b.h')).toBe('b.h')
  expect(movedPath('src2/a.h', 'src', 'drivers')).toBe('src2/a.h')
  expect(movedPath('config.h', 'src', 'drivers')).toBe('config.h')
})

describe('folderProblem', () => {
  test('accepts a folder within the limits', () => {
    expect(folderProblem(folderOf('a.ino', 'a.ino'))).toBeNull()
    expect(folderProblem({ files: [{ path: 'a.h', content: 'x'.repeat(204800) }], mainPath: 'a.h', emptyFolders: [] })).toBeNull()
  })

  test('counts bytes, not characters, and names the file', () => {
    const accents = { files: [{ path: 'a.ino', content: '' }, { path: 'src/big.h', content: 'é'.repeat(102401) }], mainPath: 'a.ino', emptyFolders: [] }
    expect(folderProblem(accents)).toBe('src/big.h is larger than 200 KiB.')
  })

  test('limits the folder as a whole', () => {
    const files = Array.from({ length: 6 }, (_, index) => ({ path: `f${index}.h`, content: 'x'.repeat(204800) }))
    expect(folderProblem({ files, mainPath: 'f0.h', emptyFolders: [] })).toBe('The files together are larger than 1 MiB.')
  })
})
