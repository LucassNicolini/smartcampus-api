import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { activityAccessWhere, isAdministrator } from '../../lib/permissions.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import {
  buildMeta,
  categoryReferenceFilter,
  idParamsSchema,
  skipTake,
  slugParamsSchema,
} from '../../schemas/common.js'
import { activityDetailSchema, activityMapItemSchema } from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import { publish } from '../../ws/hub.js'
import {
  createActivitySchema,
  listActivitiesQuerySchema,
  locationSchema,
  updateActivitySchema,
} from './activities.schemas.js'
import {
  activityInclude,
  assertCategoriesAvailable,
  assertRoleCanManageActivityType,
  assertResponsiblesBelong,
  resolveExternalUrl,
  serializeActivity,
  withMovementTotal,
  withMovementTotals,
} from './activities.service.js'

function buildOrderBy(
  sort: 'recent' | 'title' | 'movements',
): Prisma.ActivityOrderByWithRelationInput {
  if (sort === 'title') return { title: 'asc' }
  if (sort === 'movements') return { movements: { _count: 'desc' } }
  return { createdAt: 'desc' }
}

export async function activitiesRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      schema: {
        tags: ['activities'],
        operationId: 'listActivities',
        summary: 'Lista as atividades da universidade atual',
        description:
          'Gestores acessam somente atividades do seu tipo às quais estão vinculados como responsáveis. Filtra por texto (título, resumo, descrição e local), tipo, status, visibilidade pública e categorias. O parâmetro categories aceita ids ou slugs separados por vírgula (por exemplo `sdg-7,mobilidade-sustentavel`) e devolve as atividades que estejam em pelo menos uma delas. Cada item traz a quantidade de movimentações e a soma das quantidades movimentadas.',
        querystring: listActivitiesQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(activityDetailSchema),
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const {
        page,
        perPage,
        search,
        type,
        status,
        categories,
        onlyWithLocation,
        isPublic,
        startFrom,
        endTo,
        sort,
      } = request.query
      const pagination = { page, perPage }

      const where: Prisma.ActivityWhereInput = {
        universityId,
        AND: [activityAccessWhere(request.auth!, universityId)],
        ...(type ? { type } : {}),
        ...(status ? { status } : {}),
        ...(isPublic === undefined ? {} : { isPublic }),
        ...(onlyWithLocation ? { mapX: { not: null }, mapY: { not: null } } : {}),
        ...(categories.length
          ? {
              categories: {
                some: {
                  category: {
                    OR: categoryReferenceFilter(categories),
                  },
                },
              },
            }
          : {}),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { summary: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
                { locationLabel: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(startFrom ? { startDate: { gte: startFrom } } : {}),
        ...(endTo ? { endDate: { lte: endTo } } : {}),
      }

      const [rows, total] = await Promise.all([
        prisma.activity.findMany({
          where,
          include: activityInclude,
          orderBy: buildOrderBy(sort),
          ...skipTake(pagination),
        }),
        prisma.activity.count({ where }),
      ])

      const data = await withMovementTotals(rows.map(serializeActivity))

      return { data, meta: buildMeta(total, pagination) }
    },
  )

  typed.get(
    '/map',
    {
      schema: {
        tags: ['activities'],
        operationId: 'listActivitiesOnMap',
        summary: 'Atividades com pin no mapa do campus',
        description:
          'Devolve apenas as atividades que já têm coordenadas gravadas, em formato reduzido, pronto para desenhar os pins no mapa administrativo. As coordenadas mapX e mapY são percentuais da imagem do mapa.',
        querystring: listActivitiesQuerySchema.pick({ search: true, categories: true, type: true }),
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(activityMapItemSchema),
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { search, categories, type } = request.query

      const activities = await prisma.activity.findMany({
        where: {
          universityId,
          AND: [activityAccessWhere(request.auth!, universityId)],
          mapX: { not: null },
          mapY: { not: null },
          ...(type ? { type } : {}),
          ...(categories.length
            ? {
                categories: {
                  some: {
                    category: { OR: categoryReferenceFilter(categories) },
                  },
                },
              }
            : {}),
          ...(search ? { title: { contains: search, mode: 'insensitive' } } : {}),
        },
        select: {
          id: true,
          slug: true,
          title: true,
          summary: true,
          type: true,
          status: true,
          externalUrl: true,
          mapX: true,
          mapY: true,
          locationLabel: true,
          categories: {
            include: {
              category: {
                select: { id: true, name: true, colorHex: true, iconUrl: true, slug: true },
              },
            },
          },
        },
        orderBy: { title: 'asc' },
      })

      return { data: activities.map(serializeActivity) }
    },
  )

  typed.get(
    '/slug/:slug',
    {
      schema: {
        tags: ['activities'],
        operationId: 'getActivityBySlug',
        summary: 'Busca uma atividade pelo slug',
        description:
          'O slug é único dentro da universidade, o que permite URLs estáveis no front. Atividades de outra universidade devolvem 404.',
        params: slugParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityDetailSchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), slug: request.params.slug },
        include: activityInclude,
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')

      return withMovementTotal(serializeActivity(activity))
    },
  )

  typed.get(
    '/:id',
    {
      schema: {
        tags: ['activities'],
        operationId: 'getActivity',
        summary: 'Busca uma atividade pelo id',
        description:
          'Devolve a atividade com categorias, responsáveis, dados da universidade, a quantidade de movimentações e a soma das quantidades movimentadas.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityDetailSchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), id: request.params.id },
        include: activityInclude,
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')

      return withMovementTotal(serializeActivity(activity))
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'),
      schema: {
        tags: ['activities'],
        operationId: 'createActivity',
        summary: 'Cria uma atividade (projeto ou ação)',
        description:
          'Exige ao menos uma categoria, que precisa ser dos ODS padrão ou da própria universidade. O local é opcional: envie mapX e mapY em porcentagem (0 a 100) da imagem do mapa, obtidos do clique no mapa do campus. Projetos exigem externalUrl (link http/https do projeto); em ações o link é ignorado. Publica activity.created no WebSocket. Requer UNIVERSITY_ADMIN, ACTION_MANAGER (ações) ou PROJECT_MANAGER (projetos).',
        body: createActivitySchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: activityDetailSchema,
          ...errorResponses(401, 403, 409, 422, 429),
        },
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()
      const {
        categoryIds,
        responsibleIds: requestedResponsibles,
        externalUrl,
        ...data
      } = request.body

      if (
        !isAdministrator(request.auth!.role) &&
        requestedResponsibles.some((id) => id !== request.auth!.userId)
      ) {
        throw new ForbiddenError('Somente administradores podem indicar outros usuários como responsáveis.')
      }
      const responsibleIds = isAdministrator(request.auth!.role)
        ? requestedResponsibles
        : [request.auth!.userId]

      assertRoleCanManageActivityType(request.auth!.role, data.type)

      const resolvedUrl = resolveExternalUrl(data.type, externalUrl)

      await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsiblesBelong(universityId, responsibleIds)

      const slug = await buildUniqueSlug(data.title, async (candidate) => {
        const found = await prisma.activity.findFirst({ where: { universityId, slug: candidate } })
        return Boolean(found)
      })

      const activity = await prisma.activity.create({
        data: {
          ...data,
          externalUrl: resolvedUrl,
          slug,
          universityId,
          createdById: request.auth!.userId,
          categories: { create: categoryIds.map((categoryId) => ({ categoryId })) },
          ...(responsibleIds.length
            ? { responsibles: { create: responsibleIds.map((userId) => ({ userId })) } }
            : {}),
        },
        include: activityInclude,
      })

      publish({
        event: 'activity.created',
        universityId,
        activityId: activity.id,
        payload: { id: activity.id, slug: activity.slug },
      })

      return reply.status(201).send(await withMovementTotal(serializeActivity(activity)))
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'),
      schema: {
        tags: ['activities'],
        operationId: 'updateActivity',
        summary: 'Atualiza uma atividade',
        description:
          'Todos os campos são opcionais. Enviar categoryIds substitui a lista de categorias por completo, e enviar responsibleIds substitui a lista de responsáveis. Quando o tipo final for PROJECT, a atividade precisa ter externalUrl (enviado agora ou já gravado); ao virar ACTION o link é apagado. Publica activity.updated no WebSocket. Requer UNIVERSITY_ADMIN, ACTION_MANAGER (ações) ou PROJECT_MANAGER (projetos).',
        params: idParamsSchema,
        body: updateActivitySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityDetailSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), id: request.params.id },
        select: { id: true, type: true, externalUrl: true },
      })

      if (!current) throw new NotFoundError('Atividade não encontrada.')

      const { categoryIds, responsibleIds, externalUrl, ...data } = request.body

      if (!isAdministrator(request.auth!.role) && responsibleIds !== undefined) {
        throw new ForbiddenError('Somente administradores podem alterar os responsáveis.')
      }

      if (data.type) assertRoleCanManageActivityType(request.auth!.role, data.type)

      const resolvedUrl = resolveExternalUrl(
        data.type ?? current.type,
        externalUrl === undefined ? current.externalUrl : externalUrl,
      )

      if (categoryIds) await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsiblesBelong(universityId, responsibleIds)

      const activity = await prisma.activity.update({
        where: { id: current.id },
        data: {
          ...data,
          externalUrl: resolvedUrl,
          ...(categoryIds
            ? {
                categories: {
                  deleteMany: {},
                  create: categoryIds.map((categoryId) => ({ categoryId })),
                },
              }
            : {}),
          ...(responsibleIds
            ? {
                responsibles: {
                  deleteMany: {},
                  create: responsibleIds.map((userId) => ({ userId })),
                },
              }
            : {}),
        },
        include: activityInclude,
      })

      publish({
        event: 'activity.updated',
        universityId,
        activityId: activity.id,
        payload: { id: activity.id, slug: activity.slug },
      })

      return withMovementTotal(serializeActivity(activity))
    },
  )

  typed.put(
    '/:id/location',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'),
      schema: {
        tags: ['activities'],
        operationId: 'setActivityLocation',
        summary: 'Marca ou remove a atividade no mapa do campus',
        description:
          'Grava a posição do pin em porcentagem da imagem do mapa (0 a 100 em cada eixo). Para remover e salvar imediatamente, envie mapX e mapY como null; a referência do local também é apagada. As duas coordenadas devem ser preenchidas ou removidas juntas. Requer UNIVERSITY_ADMIN ou gestor responsável pela atividade do próprio tipo.',
        params: idParamsSchema,
        body: locationSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityDetailSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activity.findFirst({
        where: { ...activityAccessWhere(request.auth!, universityId), id: request.params.id },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Atividade não encontrada.')

      const activity = await prisma.activity.update({
        where: { id: current.id },
        data: request.body,
        include: activityInclude,
      })

      publish({
        event: 'activity.updated',
        universityId,
        activityId: activity.id,
        payload: { id: activity.id },
      })

      return withMovementTotal(serializeActivity(activity))
    },
  )
}
