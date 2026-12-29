import { serverUrl } from '@nota/client'

export function bridgeUrl(remote = process.env.NOTA_BRIDGE_URL) {
  if (!remote) return serverUrl('http://127.0.0.1:' + Number(process.env.NOTA_PORT || 3000))
  if (!remote.startsWith('https://') || serverUrl(remote) !== remote)
    throw Error('NOTA_BRIDGE_URL 仅填 HTTPS 源地址，不带凭据、路径或末尾斜线')
  return remote
}
