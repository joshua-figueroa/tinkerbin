import { strFromU8, unzipSync } from 'fflate'
import { expect, test } from 'vitest'
import type { CodeFolder } from './codeFiles'
import { zipCodeFolder, zipFolderName } from './codeZip'

function unzipped(folder: CodeFolder): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(zipCodeFolder(folder))).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

test('puts every file in a folder named after the main file, as the Arduino IDE needs', () => {
  const folder: CodeFolder = {
    files: [
      { path: 'blink.ino', content: 'void setup() {}\n' },
      { path: 'config.h', content: '' },
      { path: 'src/motor.cpp', content: '// café ⚡ 🚗\r\n' },
    ],
    mainPath: 'blink.ino',
    emptyFolders: ['assets'],
  }
  expect(unzipped(folder)).toEqual({
    'blink/blink.ino': 'void setup() {}\n',
    'blink/config.h': '',
    'blink/src/motor.cpp': '// café ⚡ 🚗\r\n',
  })
})

test('names the folder after any main file, and "sketch" when there is none', () => {
  expect(zipFolderName('blink.ino')).toBe('blink')
  expect(zipFolderName('main.py')).toBe('main')
  expect(zipFolderName('Makefile')).toBe('Makefile')
  expect(zipFolderName('rover.v2.ino')).toBe('rover.v2')
  expect(zipFolderName('')).toBe('sketch')
  expect(Object.keys(unzipped({ files: [{ path: 'src/a.h', content: 'x' }], mainPath: '', emptyFolders: [] }))).toEqual(['sketch/src/a.h'])
})
