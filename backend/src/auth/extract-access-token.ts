import type { Request } from 'express'

function headerValue(req: Request, name: string): string {
  const raw = req.headers[name]
  if (typeof raw === 'string') return raw.trim()
  if (Array.isArray(raw) && raw[0]) return String(raw[0]).trim()
  return ''
}

/**
 * 从请求提取访问令牌（JWT 或 lbk_ API Key）。
 * 兼容多种 Agent／网关写法：Bearer、裸 lbk_、x-api-key 等。
 */
export function extractAccessToken(req: Request): string {
  const authorization = headerValue(req, 'authorization')
  if (authorization) {
    const m = /^(?:Bearer|Token)\s+(.+)$/i.exec(authorization)
    if (m?.[1]) return m[1].trim()
    // Authorization: lbk_…（无 Bearer 前缀，部分 MCP 客户端如此）
    if (authorization.startsWith('lbk_')) return authorization
  }

  for (const name of ['x-api-key', 'api-key', 'x-leapbud-api-key']) {
    const v = headerValue(req, name)
    if (v) {
      const m = /^(?:Bearer|Token)\s+(.+)$/i.exec(v)
      return (m?.[1] || v).trim()
    }
  }

  return ''
}
