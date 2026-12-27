// Compile classic scripts separately. The server assembles them in template order;
// generated names and top-level bindings are part of the installed dashboard API.
import { transformWithEsbuild } from 'vite'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, basename } from 'node:path'
import { Script } from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const web = resolve(root, '../web')
const check = process.argv.includes('--check')
const read = async (file) => (await readFile(file, 'utf8')).replace(/\r\n/g, '\n')
const outputs = new Map()
const src = resolve(root, 'src')
for (const file of (await readdir(src, { recursive: true })).sort()) {
  if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue
  const name = basename(file, '.ts')
  const target = name === 'sw' ? 'sw.js' : 'scripts/' + name + '.js'
  if (outputs.has(target)) throw Error('Duplicate entry ' + target)
  const source = await read(resolve(src, file))
  const { code, warnings } = await transformWithEsbuild(source, file, {
    loader: 'ts',
    target: 'es2020',
    sourcemap: false,
    charset: 'utf8',
    minify: false,
    treeShaking: false,
    legalComments: 'none',
  })
  if (warnings.length) throw Error(JSON.stringify(warnings))
  // The DSM mode placeholder receives raw JSON containing double quotes.
  const js = code.replace('"{{modes}}"', "'{{modes}}'")
  if (name === 'login' && !js.includes("'{{modes}}'")) throw Error('Login template mismatch')
  if (/<\/script/i.test(js)) throw Error('Unsafe inline script in ' + file)
  new Script(js, { filename: target })
  outputs.set(
    target,
    '// Generated from frontend/src/' + file.replaceAll('\\', '/') + ' — npm run build\n' + js,
  )
}
const used = new Set(['sw.js'])
for (const page of ['home', 'login', 'db-unavailable']) {
  const template = await read(resolve(web, page + '.html'))
  const rendered = template
    .replace(/\/\* @include (scripts\/[\w/-]+\.js) \*\//g, (_, path) => {
      if (!outputs.has(path)) throw Error('Missing entry ' + path)
      used.add(path)
      return outputs.get(path)
    })
    .replaceAll('{{modes}}', '{"local":true,"dsm":false}')
    .replaceAll('{{setup}}', '1')
  new Script(
    [...rendered.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n;\n'),
    {
      filename: page,
    },
  )
}
for (const [target, code] of outputs) {
  if (!used.has(target)) throw Error('Unused entry ' + target)
  const path = resolve(web, target)
  if (!check) await writeFile(path, code)
  else if ((await read(path)) !== code)
    throw Error('Stale artifact ' + target + ' — run npm run build')
}
console.log((check ? 'Verified ' : 'Built ') + outputs.size + ' Orbit Hub browser scripts')
