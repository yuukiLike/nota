import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, preview, type InlineConfig } from 'vite'

// Freeze the old entry point so this lesson works in shallow clones and source archives.
// Bundle only its browser-safe section. The learner's input is data, never source code.
const root = fileURLToPath(new URL('./', import.meta.url))
const snapshot = new URL('../../../fixtures/agent-119/index.ts', import.meta.url)
const moduleId = fileURLToPath(new URL('./original.generated.ts', import.meta.url))

export async function startLesson(port = 3003) {
  const source = readFileSync(snapshot, 'utf8')
  const lines = source.trimEnd().split('\n')
  if (lines.length !== 119 || !lines[53].startsWith('export async function runAgent('))
    throw new Error('教学源码与行号不一致，请检查 fixtures/agent-119/index.ts')
  const config: InlineConfig = {
    root,
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: 'warn',
  }
  await build({
    ...config,
    build: {
      rollupOptions: {
        onwarn(warning, warn) {
          // lucide-react marks its React components for server component bundlers.
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')) return
          warn(warning)
        },
      },
    },
    plugins: [
      {
        name: 'nota-119',
        resolveId(id) {
          if (id === 'nota:original') return moduleId
        },
        load(id) {
          if (id !== moduleId) return
          // Lines 10–115 include the unmodified schemas, tools and runAgent.
          return [
            "import { z } from 'zod'",
            "import { noteTools } from '../../../packages/agent/catalog.ts'",
            ...lines.slice(9, 115),
            'export const source = ' + JSON.stringify(source),
          ].join('\n')
        },
      },
    ],
  })
  return preview({ ...config, preview: { host: '127.0.0.1', port } })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const app = await startLesson()
  console.log('Nota · Agent 入门（仅本机）  ' + app.resolvedUrls?.local[0])
}
