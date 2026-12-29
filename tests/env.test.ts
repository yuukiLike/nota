import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseEnv } from 'node:util'

const example = new URL('../.env.example', import.meta.url)

test('配置模板默认离线，包含模型设置且不含凭据', () => {
  const text = readFileSync(example, 'utf8')
  const env = parseEnv(text)
  assert.equal(env.NOTA_LIVE, '0')
  assert.equal(env.NOTA_LAB_LIVE, '0')
  for (const group of ['A', 'B', 'ASR']) {
    for (const field of ['URL', 'MODEL', 'KEY']) {
      const name = 'NOTA_' + group + '_' + field
      assert.ok(Object.hasOwn(env, name), '缺少 ' + name)
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (/_(KEY|TOKEN|PASSWORD|SECRET|USERS|DATABASE_URL)$/.test(name)) {
      assert.ok(!value, name + ' 在模板中必须留空')
    }
  }
  assert.ok(!/\bsk-[\w-]{16,}/.test(text), '模板中疑似含有 API 密钥')
})

test('本机初始化使用模板，重复运行保留账号和已有配置', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nota-config-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'scripts'))
  copyFileSync(example, join(root, '.env.example'))
  copyFileSync(new URL('../scripts/setup.mjs', import.meta.url), join(root, 'scripts/setup.mjs'))
  const local = join(root, '.env.local')
  const setup = () => execFileSync(process.execPath, ['scripts/setup.mjs'], { cwd: root, env: {} })
  setup()
  const created = readFileSync(local, 'utf8')
  assert.ok(created.startsWith(readFileSync(example, 'utf8')))
  assert.ok(JSON.parse(parseEnv(created).NOTA_USERS!).nota.length >= 10)
  if (process.platform !== 'win32') assert.equal(statSync(local).mode & 0o777, 0o600)
  setup()
  assert.ok(readFileSync(local, 'utf8') === created)
  writeFileSync(local, 'NOTA_PORT=3400\nNOTA_LOCAL_ASR=1\n')
  setup()
  const existing = parseEnv(readFileSync(local, 'utf8'))
  assert.equal(existing.NOTA_PORT, '3400')
  assert.equal(existing.NOTA_LOCAL_ASR, '1')
  assert.ok(existing.NOTA_USERS)
})
