import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { randomUUID } from 'crypto'
import type { Request, Response } from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { JwtPayload } from '../auth/jwt-auth.guard'
import { McpServerFactory } from './mcp.server.factory'

type McpSession = {
  transport: StreamableHTTPServerTransport
  userId: string
  account: string
  createdAt: number
  lastActiveAt: number
}

/** 闲置 session 清理（避免内存泄漏） */
const SESSION_TTL_MS = 60 * 60 * 1000

@Injectable()
export class McpSessionService implements OnModuleDestroy {
  private readonly logger = new Logger(McpSessionService.name)
  private readonly sessions = new Map<string, McpSession>()
  private readonly cleanupTimer: ReturnType<typeof setInterval>

  constructor(private readonly serverFactory: McpServerFactory) {
    this.cleanupTimer = setInterval(() => this.sweepExpired(), 10 * 60 * 1000)
    // unref：不阻止进程退出
    if (typeof this.cleanupTimer.unref === 'function') this.cleanupTimer.unref()
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer)
    for (const [id, s] of this.sessions) {
      void s.transport.close().catch(() => undefined)
      this.sessions.delete(id)
    }
  }

  async handlePost(req: Request, res: Response, user: JwtPayload): Promise<void> {
    const sessionId = this.readSessionId(req)
    try {
      if (sessionId && this.sessions.has(sessionId)) {
        const session = this.sessions.get(sessionId)!
        if (session.userId !== user.sub) {
          res.status(403).json({
            jsonrpc: '2.0',
            error: { code: -32001, message: 'Session belongs to another user' },
            id: null,
          })
          return
        }
        session.lastActiveAt = Date.now()
        await session.transport.handleRequest(req, res, req.body)
        return
      }

      if (!sessionId && isInitializeRequest(req.body)) {
        await this.openSession(req, res, user)
        return
      }

      res.status(400).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Bad Request: No valid session ID provided',
        },
        id: null,
      })
    } catch (err) {
      this.logger.error(
        `MCP POST failed: ${err instanceof Error ? err.message : String(err)}`,
      )
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        })
      }
    }
  }

  async handleGet(req: Request, res: Response, user: JwtPayload): Promise<void> {
    const sessionId = this.readSessionId(req)
    if (!sessionId || !this.sessions.has(sessionId)) {
      res.status(405).set('Allow', 'POST').send('Method Not Allowed')
      return
    }
    const session = this.sessions.get(sessionId)!
    if (session.userId !== user.sub) {
      res.status(403).send('Forbidden')
      return
    }
    session.lastActiveAt = Date.now()
    await session.transport.handleRequest(req, res)
  }

  async handleDelete(req: Request, res: Response, user: JwtPayload): Promise<void> {
    const sessionId = this.readSessionId(req)
    if (!sessionId || !this.sessions.has(sessionId)) {
      res.status(404).send('Session not found')
      return
    }
    const session = this.sessions.get(sessionId)!
    if (session.userId !== user.sub) {
      res.status(403).send('Forbidden')
      return
    }
    await session.transport.close().catch(() => undefined)
    this.sessions.delete(sessionId)
    res.status(200).send('OK')
  }

  private async openSession(
    req: Request,
    res: Response,
    user: JwtPayload,
  ): Promise<void> {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => {
        this.sessions.set(sid, {
          transport,
          userId: user.sub,
          account: user.account,
          createdAt: Date.now(),
          lastActiveAt: Date.now(),
        })
        this.logger.log(`MCP session ${sid} for ${user.account}`)
      },
    })

    transport.onclose = () => {
      const sid = transport.sessionId
      if (sid) this.sessions.delete(sid)
    }

    const server = await this.serverFactory.create()
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  }

  private readSessionId(req: Request): string | undefined {
    const raw = req.headers['mcp-session-id']
    if (typeof raw === 'string' && raw.trim()) return raw.trim()
    if (Array.isArray(raw) && raw[0]) return String(raw[0]).trim()
    return undefined
  }

  private sweepExpired() {
    const now = Date.now()
    for (const [id, s] of this.sessions) {
      if (now - s.lastActiveAt > SESSION_TTL_MS) {
        void s.transport.close().catch(() => undefined)
        this.sessions.delete(id)
        this.logger.log(`MCP session expired: ${id}`)
      }
    }
  }
}
