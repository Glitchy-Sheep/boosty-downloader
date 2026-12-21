import assert from 'node:assert/strict'
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

import { compressDirectory } from './compress-assets.mjs'

await test('rebuilding leaves a complete compressed response on an already-open descriptor', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'boosty-asset-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, 'assets')
  await mkdir(folder)
  const file = join(folder, 'view.js')
  await writeFile(file, 'old')
  await writeFile(join(folder, 'icon.svg'), '<svg/>')
  await compressDirectory(root)
  const previous = await open(file + '.gz', 'r')
  try {
    await writeFile(file, 'new')
    await compressDirectory(root)
    assert.equal(gunzipSync(await previous.readFile()).toString(), 'old')
    assert.equal(gunzipSync(await readFile(file + '.gz')).toString(), 'new')
    assert.equal(brotliDecompressSync(await readFile(file + '.br')).toString(), 'new')
  } finally {
    await previous.close()
  }
  assert.deepEqual((await readdir(folder)).sort(), [
    'icon.svg',
    'view.js',
    'view.js.br',
    'view.js.gz',
  ])
})
