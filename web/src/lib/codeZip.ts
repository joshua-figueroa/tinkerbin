import { strToU8, zipSync } from 'fflate'
import type { CodeFolder } from './codeFiles'

/**
 * The folder the zip unpacks to. The Arduino IDE only opens a sketch whose main file sits in a
 * folder of the same name, so blink.ino goes in blink/.
 */
export function zipFolderName(mainPath: string): string {
  if (mainPath === '') return 'sketch'
  const extensionStart = mainPath.lastIndexOf('.')
  return extensionStart > 0 ? mainPath.slice(0, extensionStart) : mainPath
}

export function zipCodeFolder(folder: CodeFolder): Uint8Array {
  const folderName = zipFolderName(folder.mainPath)
  return zipSync(Object.fromEntries(folder.files.map((file) => [`${folderName}/${file.path}`, strToU8(file.content)])))
}
