import fastifyJwt from '@fastify/jwt'
import type { UserRole } from '@prisma/client'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fp from 'fastify-plugin'
import { env } from '../env.js'
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'
import { verifyPassword } from '../lib/password.js'

export type AuthTokenPayload = {
  sub: string
  email: string
  name: string
  role: UserRole
  universityId: string | null
  universitySlug: string | null
}

export type AuthContext = {
  userId: string
  email: string
  name: string
  role: UserRole
  universityId: string | null
  universitySlug: string | null
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
    authorize: (
      ...roles: UserRole[]
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>
    authenticateIngest: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }

  interface FastifyRequest {
    auth: AuthContext | null
    ingest: { tokenId: string; universityId: string; activityId: string | null } | null
    tenantId: () => string
    optionalTenantId: () => string | null
    assertUniversity: (universityId: string) => void
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthTokenPayload
    user: AuthTokenPayload
  }
}

export const authPlugin = fp(async (app: FastifyInstance) => {
  await app.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: env.JWT_EXPIRES_IN },
  })

  app.decorateRequest('auth', null)
  app.decorateRequest('ingest', null)

  app.decorateRequest('tenantId', function tenantId(this: FastifyRequest) {
    const resolved = this.optionalTenantId()
    if (!resolved) {
      throw new ForbiddenError('A university scope is required for this operation')
    }
    return resolved
  })

  app.decorateRequest('optionalTenantId', function optionalTenantId(this: FastifyRequest) {
    if (this.ingest) return this.ingest.universityId
    if (!this.auth) return null
    if (this.auth.role !== 'SUPER_ADMIN') return this.auth.universityId

    const header = this.headers['x-university-id']
    if (typeof header === 'string' && header.length > 0) return header

    const query = this.query as { universityId?: string } | undefined
    if (query?.universityId) return query.universityId

    return this.auth.universityId
  })

  app.decorateRequest(
    'assertUniversity',
    function assertUniversity(this: FastifyRequest, universityId: string) {
      if (this.auth?.role === 'SUPER_ADMIN') return
      const scope = this.optionalTenantId()
      if (scope !== universityId) {
        throw new ForbiddenError('This resource belongs to another university')
      }
    },
  )

  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    try {
      const payload = await request.jwtVerify<AuthTokenPayload>()

      request.auth = {
        userId: payload.sub,
        email: payload.email,
        name: payload.name,
        role: payload.role,
        universityId: payload.universityId,
        universitySlug: payload.universitySlug,
      }
    } catch {
      throw new UnauthorizedError()
    }

    const user = await prisma.user.findUnique({
      where: { id: request.auth.userId },
      select: { id: true, isActive: true, role: true, universityId: true },
    })

    if (!user || !user.isActive) {
      throw new UnauthorizedError('User is inactive or no longer exists')
    }

    request.auth.role = user.role
    request.auth.universityId = user.universityId
  })

  app.decorate(
    'authorize',
    (...roles: UserRole[]) =>
      async (request: FastifyRequest, _reply: FastifyReply) => {
        if (!request.auth) throw new UnauthorizedError()
        if (roles.length === 0) return
        if (request.auth.role === 'SUPER_ADMIN') return
        if (!roles.includes(request.auth.role)) {
          throw new ForbiddenError('Your role cannot perform this operation')
        }
      },
  )

  app.decorate('authenticateIngest', async (request: FastifyRequest, _reply: FastifyReply) => {
    const header = request.headers['x-api-key']
    const raw = typeof header === 'string' ? header : ''

    if (!raw.startsWith('sc_')) throw new UnauthorizedError('Missing or malformed ingest token')

    const [, prefix, secret] = raw.split('_')

    if (!prefix || !secret) throw new UnauthorizedError('Malformed ingest token')

    const candidates = await prisma.ingestToken.findMany({
      where: { prefix, revokedAt: null },
      select: { id: true, tokenHash: true, universityId: true, activityId: true },
    })

    for (const candidate of candidates) {
      if (await verifyPassword(secret, candidate.tokenHash)) {
        request.ingest = {
          tokenId: candidate.id,
          universityId: candidate.universityId,
          activityId: candidate.activityId,
        }

        await prisma.ingestToken.update({
          where: { id: candidate.id },
          data: { lastUsedAt: new Date() },
        })

        return
      }
    }

    throw new UnauthorizedError('Invalid ingest token')
  })
})
