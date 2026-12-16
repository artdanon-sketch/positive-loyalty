/**
 * Снимок схем ответов, которыми разбирает сервер сборка приложения гостя.
 *
 *   node scripts/guest-contract-snapshot.mjs <сборка> <коммит>
 *
 * Сборку на телефоне уже не поправить, поэтому сервер обязан отвечать ей так, как она
 * понимает. Снимок — JSON Schema из контрактов её коммита; сверяют его тесты
 * `packages/contracts/src/guest-old-apps.test.ts` и
 * `apps/api/test/integration/guest-old-apps.integration-spec.ts`.
 * Вышла новая сборка приложения гостя — добавьте её. Сборку, которой уже ни у кого нет, уберите.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const file = join(root, 'packages/contracts/fixtures/guest-old-apps.json')
const [build, commit] = process.argv.slice(2)

if (!/^\d+$/.test(build ?? '') || !/^[0-9a-f]{7,40}$/.test(commit ?? '')) {
  throw new Error('node scripts/guest-contract-snapshot.mjs <сборка> <коммит>')
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const work = join(root, `packages/contracts/.snapshot-${build}`)

try {
  for (const path of git('ls-tree', '-r', '--name-only', commit, 'packages/contracts/src')
    .split('\n')
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
    const to = join(work, path.slice('packages/contracts/'.length))
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, git('show', `${commit}:${path}`))
  }

  writeFileSync(join(work, 'package.json'), '{"type":"module"}')

  const fromGuest = createRequire(join(root, 'apps/guest/package.json'))
  const vite = await import(pathToFileURL(fromGuest.resolve('vite')).href)
  await vite.build({
    root: work,
    configFile: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: { ssr: join(work, 'src/index.ts'), outDir: join(work, 'out'), minify: false },
  })
  const contracts = await import(pathToFileURL(join(work, 'out/index.js')).href)
  const fromContracts = createRequire(join(root, 'packages/contracts/package.json'))
  const { z } = await import(pathToFileURL(fromContracts.resolve('zod')).href)

  const snapshot = JSON.parse(readFileSync(file, 'utf8'))
  const schemas = {}
  for (const name of snapshot.responses) {
    if (contracts[name] === undefined) {
      continue // у этой сборки такого ответа ещё не было
    }
    const schema = z.toJSONSchema(contracts[name], { io: 'input' })
    delete schema.$schema
    const known = (snapshot.schemas[name] ??= [])
    const same = known.findIndex((item) => JSON.stringify(item) === JSON.stringify(schema))
    schemas[name] = same === -1 ? known.push(schema) - 1 : same
  }
  snapshot.builds[build] = { commit, schemas }
  writeFileSync(file, `${JSON.stringify(snapshot)}\n`)
  process.stdout.write(`Сборка ${build}: ${Object.keys(schemas).length} ответов\n`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
