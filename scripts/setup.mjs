import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
const path = new URL('../.env.local', import.meta.url)
const env = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
if (env.NOTA_USERS || process.env.NOTA_USERS) {
  console.log('已设置 NOTA_USERS，保留现有账号。')
} else {
  const password = randomBytes(18).toString('base64url')
  if (existsSync(path)) chmodSync(path, 0o600)
  appendFileSync(path, "\nNOTA_USERS='" + JSON.stringify({ nota: password }) + "'\n", { mode: 0o600 })
  console.log('已创建本机独立账号 nota。请妥善保管 .env.local，重启服务后登录。')
  if (process.stdout.isTTY) console.log('初始密码  ' + password)
  else console.log('请在 .env.local 的 NOTA_USERS 中查看初始密码。')
}
