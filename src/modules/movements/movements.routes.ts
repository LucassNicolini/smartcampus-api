import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError, UnprocessableError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { activityAccessWhere } from '../../lib/permissions.js'
import { buildMeta, idParamsSchema, skipTake } from '../../schemas/common.js'
import {
  movementSchema,
  movementSeriesSchema,
  movementWithActivitySchema,
} from '../../schemas/entities.js'
import {
  errorResponses,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import { publish } from '../../ws/hub.js'
import { assertRoleCanManageActivityType } from '../activities/activities.service.js'
import {
  createMovementSchema,
  listAllMovementsQuerySchema,
  listMovementsQuerySchema,
  movementSelect,
} from './movements.schemas.js'
import { buildMovementSeries } from './movements.service.js'

export async function movementsRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/:id/movements',
    {
      schema: {
        tags: ['movements'],
        operationId: 'listActivityMovements',
        summary: 'Lista as movimentações de uma ação',
        description:
          'Devolve as movimentações da ação, da data mais recente para a mais antiga, com o autor de cada lançamento. O campo totalQuantity traz a soma de todas as quantidades, não só as da página, e series traz a soma por dia de todas as movimentações, para os gráficos.',
        params: idParamsSchema,
        querystring: listMovementsQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(movementSchema).extend({
            totalQuantity: z.number().describe('Soma das quantidades de todas as movimentações'),
            series: movementSeriesSchema,
          }),
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { page, perPage } = request.query
      const pagination = { page, perPage }

      const activity = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), id: request.params.id },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')

      const where = { activityId: activity.id }

      const [data, summary, series] = await Promise.all([
        prisma.activityMovement.findMany({
          where,
          select: movementSelect,
          orderBy: [{ movedAt: 'desc' }, { createdAt: 'desc' }],
          ...skipTake(pagination),
        }),
        prisma.activityMovement.aggregate({
          where,
          _count: { _all: true },
          _sum: { quantity: true },
        }),
        buildMovementSeries(activity.id),
      ])

      return {
        data,
        meta: buildMeta(summary._count._all, pagination),
        totalQuantity: summary._sum.quantity ?? 0,
        series,
      }
    },
  )

  typed.post(
    '/:id/movements',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER'),
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['movements'],
        operationId: 'createActivityMovement',
        summary: 'Lança uma movimentação em uma ação',
        description:
          'Registra o que foi feito na ação: nome, descrição, quantidade (maior que zero, aceita decimais) e a data em que foi realizado. Só vale para atividades do tipo ACTION; projetos devolvem 422. A movimentação não pode ser editada nem excluída depois. Publica movement.created no WebSocket. Requer UNIVERSITY_ADMIN ou ACTION_MANAGER.',
        params: idParamsSchema,
        body: createMovementSchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: movementSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), id: request.params.id },
        select: { id: true, type: true },
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')
      if (activity.type !== 'ACTION') {
        throw new UnprocessableError('Só é possível registrar movimentações em ações.')
      }

      assertRoleCanManageActivityType(request.auth!.role, activity.type)

      const movement = await prisma.activityMovement.create({
        data: {
          ...request.body,
          activityId: activity.id,
          createdById: request.auth!.userId,
        },
        select: movementSelect,
      })

      publish({
        event: 'movement.created',
        universityId,
        activityId: activity.id,
        payload: { id: movement.id, activityId: activity.id },
      })

      return reply.status(201).send(movement)
    },
  )
}

export async function allMovementsRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      schema: {
        tags: ['movements'],
        operationId: 'listMovements',
        summary: 'Lista as movimentações de todas as ações da universidade',
        description:
          'Gestores acessam somente atividades do seu tipo às quais estão vinculados como responsáveis. Filtra por texto (nome e descrição da movimentação e título da ação), ação, usuário que lançou e período (from e to, pela data em que a ação foi feita). A ordem é da data mais recente para a mais antiga. O campo totalQuantity traz a soma das quantidades de todas as movimentações que atendem aos filtros, não só as da página.',
        querystring: listAllMovementsQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(movementWithActivitySchema).extend({
            totalQuantity: z.number().describe('Soma das quantidades filtradas'),
          }),
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { page, perPage, search, activityId, createdById, from, to } = request.query
      const pagination = { page, perPage }

      const where: Prisma.ActivityMovementWhereInput = {
        activity: {
          ...activityAccessWhere(request.auth!, universityId),
          ...(activityId ? { id: activityId } : {}),
        },
        ...(createdById ? { createdById } : {}),
        ...(from || to
          ? { movedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
                { activity: { title: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      }

      const [data, summary] = await Promise.all([
        prisma.activityMovement.findMany({
          where,
          select: {
            ...movementSelect,
            activity: { select: { id: true, slug: true, title: true } },
          },
          orderBy: [{ movedAt: 'desc' }, { createdAt: 'desc' }],
          ...skipTake(pagination),
        }),
        prisma.activityMovement.aggregate({
          where,
          _count: { _all: true },
          _sum: { quantity: true },
        }),
      ])

      return {
        data,
        meta: buildMeta(summary._count._all, pagination),
        totalQuantity: summary._sum.quantity ?? 0,
      }
    },
  )
}
