import { createInterface } from 'node:readline/promises'
import { connectSuno, SunoError } from './index.ts'

const help = `Nota · Suno（当前离线）
  pnpm suno connect           授权并列出工具及参数，不生成音乐
  pnpm suno connect --create  授权后输入原创描述，确认后提交一次，会使用 Suno 额度
授权只保留在当前进程内。详见 docs/suno.md。`

async function run(args: string[]) {
  if (args.length === 0 || (args.length === 1 && ['-h', '--help'].includes(args[0])))
    return console.log(help)
  const create = args.length === 2 && args[1] === '--create'
  if (args[0] !== 'connect' || (args.length > 1 && !create)) throw new SunoError(help)
  if (create && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw new SunoError('生成音乐需使用交互终端确认')
  const session = await connectSuno(create ? 'create' : 'list', (url) => {
    console.error('请在本机浏览器打开以下临时链接，3 分钟内登录并授权。不要分享此链接。')
    console.error(url.href)
  })
  try {
    if (!create) return console.log(JSON.stringify(session.tools, null, 2))
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const text = await terminal.question('请输入原创音乐描述（最多 1000 字符）\n> ')
      const sent = await session.createOriginal(text, async (request) => {
        console.log(JSON.stringify(request, null, 2))
        return (
          (await terminal.question(
            '确认这是原创请求，并允许 Suno 使用额度？输入 CREATE 提交，其余取消\n> ',
          )) === 'CREATE'
        )
      })
      console.log(sent ? '请求已提交，请在 Suno 曲库查看进度。' : '已取消，没有提交生成请求。')
    } finally {
      terminal.close()
    }
  } finally {
    await session.close()
  }
}

try {
  await run(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof SunoError ? error.message : 'Suno 会话已中断，请在曲库核对结果。')
  process.exitCode = 1
}
