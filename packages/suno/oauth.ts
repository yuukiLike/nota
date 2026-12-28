import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'

export const endpoint = 'https://api.suno.com/mcp'
const issuer = 'https://studio-api-prod.suno.com/api/v2/external/oauth'

export class SunoError extends Error {}

// Restrict discovery and credential-bearing requests to Suno, including redirects.
const allowed = new Set([
  endpoint,
  'https://api.suno.com/.well-known/oauth-protected-resource/mcp',
  'https://studio-api-prod.suno.com/.well-known/oauth-authorization-server/api/v2/external/oauth',
  issuer + '/register/',
  issuer + '/token/',
])
export async function sunoFetch(url: string | URL, init: RequestInit = {}) {
  if (!allowed.has(String(url))) throw new SunoError('Suno 连接地址不在许可列表中')
  const timeout = AbortSignal.timeout(30_000)
  return fetch(url, {
    ...init,
    redirect: 'error',
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
}

function waitForCode(server: Server, redirect: URL, state: string) {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SunoError('Suno 授权超时，请重新连接')), 180_000)
    server.once('close', () => clearTimeout(timer))
    server.on('request', (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      if (
        req.method !== 'GET' ||
        req.headers.host !== redirect.host ||
        !req.url?.startsWith('/callback?')
      )
        return res.writeHead(404).end()
      const params = new URL(req.url, redirect).searchParams
      if (
        params.getAll('state').length !== 1 ||
        params.get('state') !== state ||
        (params.has('iss') && params.get('iss') !== issuer)
      )
        return res.writeHead(400).end('授权校验失败，请回到终端提供的链接。')
      const code = params.get('code')
      if (!code || params.getAll('code').length !== 1 || params.has('error')) {
        res.writeHead(400).end('没有完成授权，可以关闭本页。')
        return reject(new SunoError('Suno 授权已取消或被拒绝'))
      }
      res.end('已收到授权回调，请回到终端查看连接结果。')
      resolve(code)
    })
  })
}

export async function authorize(create: boolean, onLogin: (url: URL) => void | Promise<void>) {
  const info = await discoverOAuthServerInfo(endpoint, { fetchFn: sunoFetch })
  const metadata = info.authorizationServerMetadata
  if (
    info.resourceMetadata?.resource !== endpoint ||
    info.authorizationServerUrl !== issuer ||
    metadata?.issuer !== issuer ||
    metadata.authorization_endpoint !== issuer + '/authorize/' ||
    metadata.registration_endpoint !== issuer + '/register/' ||
    metadata.token_endpoint !== issuer + '/token/'
  )
    throw new SunoError('无法校验 Suno 授权服务，请检查网络及官方 MCP 配置')

  const server = createServer()
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new SunoError('无法启动本机授权回调')
    const redirect = new URL('http://127.0.0.1:' + address.port + '/callback')
    const scope = create ? 'api:v0 credits:spend library:write' : 'api:v0'
    const clientInformation = await registerClient(issuer, {
      metadata,
      scope,
      clientMetadata: {
        client_name: 'Nota CLI',
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        redirect_uris: [redirect.href],
      },
      fetchFn: sunoFetch,
    })
    const state = randomBytes(32).toString('hex')
    const params = { metadata, clientInformation, resource: endpoint }
    const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
      ...params,
      redirectUrl: redirect,
      scope,
      state,
    })
    const [authorizationCode] = await Promise.all([
      waitForCode(server, redirect, state),
      onLogin(authorizationUrl),
    ])
    const tokens = await exchangeAuthorization(issuer, {
      ...params,
      authorizationCode,
      codeVerifier,
      redirectUri: redirect,
      fetchFn: sunoFetch,
    })
    if (!tokens.access_token || tokens.token_type.toLowerCase() !== 'bearer')
      throw new SunoError('Suno 授权未返回可用凭证')
    return tokens.access_token
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
