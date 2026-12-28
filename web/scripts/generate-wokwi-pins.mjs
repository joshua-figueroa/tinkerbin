import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const packageDirectory = resolve(scriptDirectory, '../node_modules/@wokwi/elements/dist/esm')
const outputPath = resolve(scriptDirectory, '../../internal/projects/wokwi-pins.json')
const filenames = await readdir(packageDirectory)
const pinsByType = {}

for (const filename of filenames) {
  const match = /^([a-z0-9-]+)-element\.js$/.exec(filename)
  if (!match) continue

  const source = await readFile(resolve(packageDirectory, filename), 'utf8')
  const pinInfoBlocks = source.matchAll(/(?:this\.pinInfo\s*=\s*\[|get pinInfo\(\)\s*\{[\s\S]*?return\s*\[)([\s\S]*?)\n\s*\];/g)
  const pinNames = new Set()
  for (const block of pinInfoBlocks) {
    for (const pin of block[1].matchAll(/\bname:\s*['"]([^'"]+)['"]/g)) pinNames.add(pin[1])
  }
  if (pinNames.size > 0) pinsByType[`wokwi-${match[1]}`] = [...pinNames]
}

const output = {
  source: '@wokwi/elements',
  version: JSON.parse(await readFile(resolve(scriptDirectory, '../node_modules/@wokwi/elements/package.json'), 'utf8')).version,
  pins: Object.fromEntries(Object.entries(pinsByType).sort(([left], [right]) => left.localeCompare(right))),
}
await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`)
process.stdout.write(`Wrote pin names for ${Object.keys(pinsByType).length} Wokwi part types\n`)
