import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { idParamsSchema } from '../../schemas/common.js'

const createTokenSchema = z.object({
  name: z.string().min(3).max(120),
  activityId: z.string().uuid().optional().nullable(),
})

export async function tokensRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['ingest-tokens'],
        summary: 'List the device tokens of the current university',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const data = await prisma.ingestToken.findMany({
        where: { universityId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          slug: true,
          prefix: true,
          activityId: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
          activity: { select: { id: true, slug: true, title: true } },
        },
      })

      return { data }
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['ingest-tokens'],
        summary: 'Create a device token used by IoT devices to send records',
        body: createTokenSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      if (request.body.activityId) {
        const activity = await prisma.activity.findFirst({
          where: { id: request.body.activityId, universityId },
          select: { id: true },
        })

        if (!activity) throw new NotFoundError('Activity')
      }

      const slug = await buildUniqueSlug(request.body.name, async (candidate) => {
        const found = await prisma.ingestToken.findFirst({
          where: { universityId, slug: candidate },
        })
        return Boolean(found)
      })

      const prefix = randomBytes(4).toString('hex')
      const secret = randomBytes(24).toString('hex')

      const token = await prisma.ingestToken.create({
        data: {
          universityId,
          activityId: request.body.activityId ?? null,
          name: request.body.name,
          slug,
          prefix,
          tokenHash: await hashPassword(secret),
        },
        select: {
          id: true,
          name: true,
          slug: true,
          prefix: true,
          activityId: true,
          createdAt: true,
        },
      })

      return reply.status(201).send({ ...token, token: `sc_${prefix}_${secret}` })
    },
  )

  typed.post(
    '/:id/revoke',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['ingest-tokens'],
        summary: 'Revoke a device token',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.ingestToken.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Device token')

      return prisma.ingestToken.update({
        where: { id: current.id },
        data: { revokedAt: new Date() },
        select: { id: true, revokedAt: true },
      })
    },
  )

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['ingest-tokens'],
        summary: 'Delete a device token',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.ingestToken.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Device token')

      await prisma.ingestToken.delete({ where: { id: current.id } })

      return reply.status(204).send()
    },
  )
}
