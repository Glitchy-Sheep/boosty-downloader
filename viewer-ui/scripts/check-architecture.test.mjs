import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { checkArchitecture } from './check-architecture.ts'

/** @param {import('node:test').TestContext} t
 * @param {Record<string, string>} files
 */
function inspect(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'viewer-boundaries-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(
    join(root, 'tsconfig.app.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: { '~/*': ['./src/*'] },
      },
      include: ['src'],
      exclude: ['src/app/ignored.ts'],
    }),
  )
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, 'src', file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents)
  }
  return checkArchitecture(root)
}

await test('type imports, a public entry and a test of a private module are legal', (t) => {
  assert.deepEqual(
    inspect(t, {
      'main.tsx': "import { current } from '~/features/posts'; current()",
      'features/posts/index.ts': "export { selected as current } from './model/current'",
      'features/posts/model/current.ts':
        "import type { Post } from '~/library/model/post'; export const selected = (): Post => ({ document: 'title' })",
      'library/model/post.ts': 'export type Post = { document: string }',
      'features/posts/current.test.ts': "import { selected } from './model/current'; selected()",
    }),
    [],
  )
})

await test('the compiler resolves re-exports, aliases, type imports and lazy modules', (t) => {
  const output = inspect(t, {
    'main.tsx': "import '~/features/gallery'",
    'features/gallery/index.ts': [
      "export * from '~/features/posts/private'",
      "import type { Post } from '../posts/row'",
      "type Ref = import('~/features/posts/id').Id",
      "import('~/features/posts/lazy')",
      'import(computed)',
      "require('../posts/row')",
    ].join('\n'),
    'features/posts/private.ts': 'export const value = 2',
    'features/posts/row.ts': 'export type Post = number',
    'features/posts/id.ts': 'export type Id = string',
    'features/posts/lazy.ts': 'export const open = true',
  }).join('\n')
  for (const path of ['private', 'row', 'id', 'lazy']) {
    assert.match(output, new RegExp('A3 .* -> features/posts/' + path + '\\.ts'))
  }
  assert.match(output, /A3 computed import/)
  assert.match(output, /A3 use an ESM import/)
})

await test('runtime, models, the library and the kit have independent boundaries', (t) => {
  const output = inspect(t, {
    'main.tsx': "import '~/features/posts'; import '~/test/fixture'",
    'test/fixture.ts': 'export {}',
    'features/posts/index.ts': "import './model/filter'; import '~/app/router'",
    'app/router.ts': 'export {}',
    'features/posts/model/filter.ts': "import '~/library/data/api'; fetch('/api')",
    'library/data/api.ts': "import '~/ui-kit/button'; import '~/app/router'",
    'ui-kit/button.ts': "import '~/features/posts'",
  }).join('\n')
  assert.match(output, /A1 model uses fetch/)
  assert.match(output, /A1 model imports presentation/)
  assert.match(output, /A2 runtime imports tests/)
  assert.match(output, /A2 feature depends on app/)
  assert.match(output, /A2 UI kit depends on the viewer/)
  assert.match(output, /A2 library depends on a screen/)
  assert.match(output, /A4 cycle features\/posts\/index.ts/)
})

await test('the feature graph catches a dependency loop without an import cycle', (t) => {
  const output = inspect(t, {
    'main.tsx': "import '~/features/posts'; import '~/features/media'; import '~/app/a'",
    'features/posts/index.ts': "import '~/features/media'",
    'features/media/index.ts': 'export {}',
    'features/media/detail.ts': "import '~/features/posts'",
    'app/a.ts': "import './b'",
    'app/b.ts': "import './a'",
  }).join('\n')
  assert.match(output, /A4 cycle (posts -> media -> posts|media -> posts -> media)/)
  assert.match(output, /A4 cycle app\/[ab].ts/)
})

await test('even files without imports and symbols without consumers are checked', (t) => {
  const output = inspect(t, {
    'main.tsx': "import '~/app/router'",
    'app/router.ts': 'export const abandoned = 0',
    'app/ignored.ts': 'export {}',
    'features/files/utils.ts': 'export {}',
    'other/unused.ts': 'export {}',
  }).join('\n')
  assert.match(output, /ignored.ts A2 outside tsconfig/)
  assert.match(output, /other\/unused.ts A2 unknown source/)
  assert.match(output, /utils.ts N1 name the responsibility/)
  assert.match(output, /unused.ts N2 unreachable/)
  assert.match(output, /router.ts N3 unused export abandoned/)
})
