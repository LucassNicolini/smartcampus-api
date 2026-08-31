import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { idParamsSchema } from '../../schemas/common.js'
import { ingestTokenCreatedSchema, ingestTokenSchema } from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  noContentSchema,
  tenantErrors,
} from '../../schemas/responses.js'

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
        operationId: 'listIngestTokens',
        summary: 'Lista os tokens dos dispositivos da universidade',
        description:
          'O banco guarda apenas o hash do segredo, então o token completo nunca aparece aqui: use o prefixo para identificá-lo. Requer UNIVERSITY_ADMIN ou EDITOR.',
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(ingestTokenSchema),
          ...tenantErrors,
        },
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
        operationId: 'createIngestToken',
        summary: 'Cria um token para um dispositivo IoT',
        description:
          'O token completo (`sc_<prefixo>_<segredo>`) é devolvido apenas nesta resposta e não pode ser recuperado depois, porque o banco guarda somente o hash do segredo. Informe activityId para restringir o dispositivo a uma única atividade. Requer UNIVERSITY_ADMIN.',
        body: createTokenSchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: ingestTokenCreatedSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'revokeIngestToken',
        summary: 'Revoga um token de dispositivo',
        description:
          'Mantém o histórico do token, mas passa a recusar novos envios com 401. Use quando um sensor for desativado ou o segredo vazar. Requer UNIVERSITY_ADMIN.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: z
            .object({ id: z.string().uuid(), revokedAt: z.date().nullable() })
            .describe('Token revogado'),
          ...errorResponses(401, 403, 404, 429),
        },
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
        operationId: 'deleteIngestToken',
        summary: 'Exclui um token de dispositivo',
        description:
          'Remove o token definitivamente. Os registros já enviados por ele continuam gravados. Requer UNIVERSITY_ADMIN.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          204: noContentSchema,
          ...errorResponses(401, 403, 404, 429),
        },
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

      return reply.status(204).send(null)
    },
  )
}
