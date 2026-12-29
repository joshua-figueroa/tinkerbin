import { expect, test } from 'vitest'
import { languageForPath } from './codeLanguage'

test.each([
  ['sketch.ino', 'cpp'], ['config.h', 'cpp'], ['a.hpp', 'cpp'], ['a.c', 'cpp'], ['src/motor.cpp', 'cpp'], ['SKETCH.INO', 'cpp'],
  ['main.py', 'python'], ['diagram.json', 'json'],
  ['README', 'text'], ['notes.txt', 'text'], ['src/ino', 'text'], ['archive.ino.bak', 'text'],
])('%s is highlighted as %s', (path, language) => {
  expect(languageForPath(path)).toBe(language)
})
