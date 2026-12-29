export type CodeLanguage = 'cpp' | 'python' | 'json' | 'text'

const languageByExtension: Record<string, CodeLanguage> = {
  ino: 'cpp', h: 'cpp', hpp: 'cpp', c: 'cpp', cpp: 'cpp',
  py: 'python',
  json: 'json',
}

/** Which syntax highlighting a file gets, from its extension. */
export function languageForPath(path: string): CodeLanguage {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const extensionStart = name.lastIndexOf('.')
  if (extensionStart < 0) return 'text'
  return languageByExtension[name.slice(extensionStart + 1).toLowerCase()] ?? 'text'
}
