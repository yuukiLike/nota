import { existsSync } from 'node:fs'
const env = new URL('../.env.local', import.meta.url)
if (existsSync(env)) process.loadEnvFile(env)
