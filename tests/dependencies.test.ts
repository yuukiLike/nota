import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

test('工作区外部依赖必须精确到版本，传递依赖由冻结安装核对', () => {
  const manifests = ['package.json', ...globSync('{apps,examples,packages}/*/package.json')]
  assert.ok(manifests.includes('apps/mobile/package.json'))
  for (const file of manifests) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, version] of Object.entries<string>(pkg[group] ?? {})) {
        if (name.startsWith('@nota/') && version === 'workspace:*') continue
        assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/, `${file} / ${name}`)
      }
    }
  }
})
