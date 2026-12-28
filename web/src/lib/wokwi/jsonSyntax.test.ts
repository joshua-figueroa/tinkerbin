import { describe, expect, it } from 'vitest'
import { findJsonSyntaxError } from './jsonSyntax'

describe('findJsonSyntaxError', () => {
  it.each([
    '{}', '[]', ' { "a" : [1, -2.5e3, true, false, null, "x\\n\\u00e9"] } \n', '"text"', '0', '-0.5',
    '{"version":1,"parts":[{"id":"led1","attrs":{}}],"connections":[["a:1","b:2","red",["v10","*"]]]}',
  ])('accepts %s', (text) => {
    expect(findJsonSyntaxError(text)).toBeNull()
    expect(() => JSON.parse(text) as unknown).not.toThrow()
  })

  it.each([
    ['{"a": 1,}', 1, 9, 'Expected a property name in double quotes'],
    ['{\n  "version": 1\n  "parts": []\n}', 3, 3, 'Expected "," or "}"'],
    ['{\n  "parts": [1, 2\n}', 3, 1, 'Expected "," or "]"'],
    ['{"a" 1}', 1, 6, 'Expected ":"'],
    ["{'a': 1}", 1, 2, 'Expected a property name in double quotes'],
    ['{"a": tru}', 1, 7, 'Unexpected text'],
    ['{"a": 01}', 1, 8, 'Expected "," or "}"'],
    ['{"a": "unterminated}', 1, 21, 'This text is missing its closing double quote'],
    ['{"a": "line\nbreak"}', 1, 12, 'Text can\'t contain a line break'],
    ['{"a": "bad \\x escape"}', 1, 12, 'Unknown escape'],
    ['{"a": 1} extra', 1, 10, 'Unexpected text after the end of the JSON'],
    ['', 1, 1, 'The JSON is empty'],
    ['{"a": 1', 1, 8, 'Expected "," or "}"'],
    ['[1,,2]', 1, 4, 'Expected a value'],
    ['{"a": -}', 1, 8, 'Expected a digit'],
  ])('finds the error in %j', (text, line, column, message) => {
    const error = findJsonSyntaxError(text)
    expect(error).toMatchObject({ line, column })
    expect(error?.message).toContain(message)
    expect(() => JSON.parse(text) as unknown).toThrow()
  })
})
