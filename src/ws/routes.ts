import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import type { UserRole } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { activityAccessWhere, isAdministrator } from '../lib/permissions.js'
import {
  activityChannel,
  publicUniversityChannel,
  removeSocket,
  subscribe,
  subscriptionsOf,
  universityChannel,
  managerUniversityChannel,
  unsubscribe,
} from './hub.js'

type TokenPayload = {
  sub: string
  role: UserRole
  universityId: string | null
}

const querySchema = z.object({
  token: z.string().optional(),
  universityId: z.string().uuid().optional(),
  activityId: z.string().uuid().optional(),
  universitySlug: z.string().optional(),
  activitySlug: z.string().optional(),
})

const clientMessageSchema = z.union([
  z.object({
    type: z.literal('subscribe'),
    universityId: z.string().uuid().optional(),
    activityId: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal('unsubscribe'),
    channel: z.string().min(1),
  }),
  z.object({ type: z.literal('ping') }),
])

async function resolveToken(app: FastifyInstance, token?: string): Promise<TokenPayload | null> {
  if (!token) return null

  try {
    const payload = app.jwt.verify<TokenPayload>(token)
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, isActive: true, role: true, universityId: true },
    })
    return user?.isActive
      ? { sub: user.id, role: user.role, universityId: user.universityId }
      : null
  } catch {
    return null
  }
}

function canAccessUniversity(user: TokenPayload | null, universityId: string): boolean {
  if (!user) return false
  if (user.role === 'SUPER_ADMIN') return true
  return user.universityId === universityId
}

async function authorizeActivity(
  activityId: string,
  user: TokenPayload | null,
): Promise<{ activityId: string; universityId: string } | null> {
  if (user && !isAdministrator(user.role)) {
    if (!user.universityId) return null
    const ownActivity = await prisma.activity.findFirst({
      where: {
        ...activityAccessWhere({ userId: user.sub, role: user.role }, user.universityId),
        id: activityId,
      },
      select: { id: true, universityId: true },
    })
    return ownActivity
      ? { activityId: ownActivity.id, universityId: ownActivity.universityId }
      : null
  }
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, universityId: true, isPublic: true },
  })

  if (!activity) return null
  if (activity.isPublic) return { activityId: activity.id, universityId: activity.universityId }
  if (canAccessUniversity(user, activity.universityId)) {
    return { activityId: activity.id, universityId: activity.universityId }
  }

  return null
}

export async function websocketRoutes(app: FastifyInstance): Promise<void> {
  app.get('/ws', { websocket: true, config: { rateLimit: false } }, async (connection, request) => {
    const socket = connection as unknown as WebSocket
    const parsedQuery = querySchema.safeParse(request.query)

    if (!parsedQuery.success) {
      socket.close(1008, 'Parâmetros de conexão inválidos.')
      return
    }

    const query = parsedQuery.data
    const user = await resolveToken(app, query.token)

    let universityId = query.universityId ?? null
    let activityId = query.activityId ?? null

    if (!universityId && query.universitySlug) {
      const university = await prisma.university.findUnique({
        where: { slug: query.universitySlug },
        select: { id: true },
      })
      universityId = university?.id ?? null
    }

    if (!activityId && query.activitySlug && universityId) {
      const activity = await prisma.activity.findUnique({
        where: { universityId_slug: { universityId, slug: query.activitySlug } },
        select: { id: true },
      })
      activityId = activity?.id ?? null
    }

    if (activityId) {
      const authorized = await authorizeActivity(activityId, user)
      if (authorized) subscribe(socket, activityChannel(authorized.activityId))
    }

    if (universityId && canAccessUniversity(user, universityId)) {
      subscribe(
        socket,
        user && isAdministrator(user.role)
          ? universityChannel(universityId)
          : managerUniversityChannel(universityId),
      )
    } else if (universityId && !activityId) {
      // Visitante do mapa público: recebe os avisos da universidade, sem dados.
      subscribe(socket, publicUniversityChannel(universityId))
    }

    socket.send(
      JSON.stringify({
        event: 'connected',
        channels: subscriptionsOf(socket),
        at: new Date().toISOString(),
      }),
    )

    socket.on('message', async (raw) => {
      let parsed: unknown

      try {
        parsed = JSON.parse(raw.toString())
      } catch {
        return
      }

      const message = clientMessageSchema.safeParse(parsed)
      if (!message.success) return

      if (message.data.type === 'ping') {
        socket.send(JSON.stringify({ event: 'pong', at: new Date().toISOString() }))
        return
      }

      if (message.data.type === 'unsubscribe') {
        unsubscribe(socket, message.data.channel)
        socket.send(JSON.stringify({ event: 'subscriptions', channels: subscriptionsOf(socket) }))
        return
      }

      if (message.data.activityId) {
        const authorized = await authorizeActivity(message.data.activityId, user)
        if (authorized) subscribe(socket, activityChannel(authorized.activityId))
      }

      if (message.data.universityId && canAccessUniversity(user, message.data.universityId)) {
        subscribe(
          socket,
          user && isAdministrator(user.role)
            ? universityChannel(message.data.universityId)
            : managerUniversityChannel(message.data.universityId),
        )
      }

      socket.send(JSON.stringify({ event: 'subscriptions', channels: subscriptionsOf(socket) }))
    })

    socket.on('close', () => {
      removeSocket(socket)
    })
  })
}
