export interface JsonSyntaxError {
  message: string
  /** Both start at 1. */
  line: number
  column: number
}

/**
 * Finds the first syntax error in JSON text, with its line and column. `JSON.parse` words its
 * errors differently in every browser and some give no position at all, so this checks the text
 * itself. Returns null when the text is valid JSON.
 */
export function findJsonSyntaxError(text: string): JsonSyntaxError | null {
  let position = 0

  class SyntaxProblem extends Error {
    readonly at: number
    constructor(message: string, at = position) {
      super(message)
      this.at = at
    }
  }

  const skipWhitespace = () => {
    while (position < text.length && ' \t\n\r'.includes(text.charAt(position))) position++
  }

  const readString = () => {
    position++ // Opening quote.
    for (;;) {
      if (position >= text.length) throw new SyntaxProblem('This text is missing its closing double quote')
      const character = text.charAt(position)
      if (character === '"') {
        position++
        return
      }
      if (character === '\n' || character === '\r') throw new SyntaxProblem('Text can\'t contain a line break. Use \\n instead')
      if (character < ' ') throw new SyntaxProblem('Text can\'t contain a control character')
      if (character === '\\') {
        const escape = text.charAt(position + 1)
        if (escape === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(position + 2, position + 6))) throw new SyntaxProblem('\\u must be followed by four hex digits')
          position += 6
          continue
        }
        if (!'"\\/bfnrt'.includes(escape) || escape === '') throw new SyntaxProblem(`Unknown escape \\${escape}`)
        position += 2
        continue
      }
      position++
    }
  }

  const readDigits = () => {
    const start = position
    while (position < text.length && text.charAt(position) >= '0' && text.charAt(position) <= '9') position++
    if (position === start) throw new SyntaxProblem('Expected a digit')
  }

  const readNumber = () => {
    if (text.charAt(position) === '-') position++
    if (text.charAt(position) === '0') position++
    else readDigits()
    if (text.charAt(position) === '.') {
      position++
      readDigits()
    }
    if (text.charAt(position) === 'e' || text.charAt(position) === 'E') {
      position++
      if (text.charAt(position) === '+' || text.charAt(position) === '-') position++
      readDigits()
    }
  }

  const readValue = () => {
    skipWhitespace()
    const character = text.charAt(position)
    if (character === '{') return readObject()
    if (character === '[') return readArray()
    if (character === '"') return readString()
    if (character === '-' || (character >= '0' && character <= '9')) return readNumber()
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, position)) {
        position += literal.length
        return
      }
    }
    if (character === '' || ',]}:'.includes(character)) throw new SyntaxProblem('Expected a value')
    throw new SyntaxProblem('Unexpected text. Expected a value: text in double quotes, a number, true, false, null, { or [')
  }

  const readObject = () => {
    position++ // Opening brace.
    skipWhitespace()
    if (text.charAt(position) === '}') {
      position++
      return
    }
    for (;;) {
      skipWhitespace()
      if (text.charAt(position) !== '"') throw new SyntaxProblem('Expected a property name in double quotes')
      readString()
      skipWhitespace()
      if (text.charAt(position) !== ':') throw new SyntaxProblem('Expected ":" after the property name')
      position++
      readValue()
      skipWhitespace()
      const next = text.charAt(position)
      if (next === '}') {
        position++
        return
      }
      if (next !== ',') throw new SyntaxProblem('Expected "," or "}"')
      position++
    }
  }

  const readArray = () => {
    position++ // Opening bracket.
    skipWhitespace()
    if (text.charAt(position) === ']') {
      position++
      return
    }
    for (;;) {
      readValue()
      skipWhitespace()
      const next = text.charAt(position)
      if (next === ']') {
        position++
        return
      }
      if (next !== ',') throw new SyntaxProblem('Expected "," or "]"')
      position++
    }
  }

  try {
    skipWhitespace()
    if (position >= text.length) throw new SyntaxProblem('The JSON is empty')
    readValue()
    skipWhitespace()
    if (position < text.length) throw new SyntaxProblem('Unexpected text after the end of the JSON')
    return null
  } catch (error) {
    if (!(error instanceof SyntaxProblem)) throw error
    const before = text.slice(0, error.at)
    const line = before.split('\n').length
    const column = error.at - (before.lastIndexOf('\n') + 1) + 1
    return { message: error.message, line, column }
  }
}
