import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import {
  buildMeta,
  categoryReferenceFilter,
  idParamsSchema,
  skipTake,
  slugParamsSchema,
} from '../../schemas/common.js'
import {
  activityDashboardSchema,
  activityDetailSchema,
  activityMapItemSchema,
} from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import { publish } from '../../ws/hub.js'
import { buildActivityDashboard } from './activity-dashboard.js'
import {
  createActivitySchema,
  dashboardQuerySchema,
  listActivitiesQuerySchema,
  locationSchema,
  updateActivitySchema,
} from './activities.schemas.js'
import {
  activityInclude,
  assertCategoriesAvailable,
  assertRoleCanManageActivity,
  assertRoleCanManageKind,
  assertResponsiblesBelong,
  resolveMetricsInput,
  serializeActivity,
} from './activities.service.js'

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return ''

  const text = String(value)

  return /["\n\r,;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function buildOrderBy(
  sort: 'recent' | 'title' | 'records',
): Prisma.ActivityOrderByWithRelationInput {
  if (sort === 'title') return { title: 'asc' }
  if (sort === 'records') return { records: { _count: 'desc' } }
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
          'Filtra por texto (título, resumo, descrição e local), tipo, status, visibilidade pública e categorias. O parâmetro categories aceita ids ou slugs separados por vírgula (por exemplo `sdg-7,mobilidade-sustentavel`) e devolve as atividades que estejam em pelo menos uma delas.',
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
        kind,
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
        ...(kind ? { kind } : {}),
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

      return { data: rows.map(serializeActivity), meta: buildMeta(total, pagination) }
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
        querystring: listActivitiesQuerySchema.pick({ search: true, categories: true, kind: true }),
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(activityMapItemSchema),
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { search, categories, kind } = request.query

      const activities = await prisma.activity.findMany({
        where: {
          universityId,
          mapX: { not: null },
          mapY: { not: null },
          ...(kind ? { kind } : {}),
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
          kind: true,
          status: true,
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
        where: { universityId, slug: request.params.slug },
        include: activityInclude,
      })

      if (!activity) throw new NotFoundError('Activity')

      return serializeActivity(activity)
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
          'Devolve a atividade com categorias, medições configuradas (e a contagem de registros de cada uma), responsável e dados da universidade.',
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
        where: { id: request.params.id, universityId },
        include: activityInclude,
      })

      if (!activity) throw new NotFoundError('Activity')

      return serializeActivity(activity)
    },
  )

  typed.get(
    '/:id/dashboard',
    {
      schema: {
        tags: ['activities'],
        operationId: 'getActivityDashboard',
        summary: 'Dados agregados de uma atividade para os gráficos',
        description:
          'Para cada medição devolve total, média, mínimo, máximo, último valor, quantidade de registros e a série temporal agrupada por hora, dia, semana ou mês. O campo highlight já traz o valor consolidado conforme a agregação configurada na medição, que é o número exibido nos cartões.',
        params: idParamsSchema,
        querystring: dashboardQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityDashboardSchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Activity')

      return buildActivityDashboard({
        activityId: activity.id,
        granularity: request.query.granularity,
        from: request.query.from,
        to: request.query.to,
      })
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
          'Exige ao menos uma categoria, que precisa ser dos ODS padrão ou da própria universidade. O local é opcional: envie mapX e mapY em porcentagem (0 a 100) da imagem do mapa, obtidos do clique no mapa do campus. As medições podem apontar para um tipo do catálogo (templateId) ou ser definidas manualmente; a chave (key) é gerada a partir do nome e é o que os dispositivos usam ao enviar registros. Publica activity.created no WebSocket. Requer UNIVERSITY_ADMIN, ACTION_MANAGER (ações) ou PROJECT_MANAGER (projetos).',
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
      const { categoryIds, metrics, responsibleIds, ...data } = request.body

      assertRoleCanManageKind(request.auth!.role, data.kind)

      await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsiblesBelong(universityId, responsibleIds)

      const slug = await buildUniqueSlug(data.title, async (candidate) => {
        const found = await prisma.activity.findFirst({ where: { universityId, slug: candidate } })
        return Boolean(found)
      })

      const metricsData = await resolveMetricsInput(universityId, metrics)

      const activity = await prisma.activity.create({
        data: {
          ...data,
          slug,
          universityId,
          createdById: request.auth!.userId,
          categories: { create: categoryIds.map((categoryId) => ({ categoryId })) },
          ...(responsibleIds.length
            ? { responsibles: { create: responsibleIds.map((userId) => ({ userId })) } }
            : {}),
          ...(metricsData.length ? { metrics: { create: metricsData } } : {}),
        },
        include: activityInclude,
      })

      publish({
        event: 'activity.created',
        universityId,
        activityId: activity.id,
        payload: { id: activity.id, slug: activity.slug },
      })

      return reply.status(201).send(serializeActivity(activity))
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
          'Todos os campos são opcionais. Enviar categoryIds substitui a lista de categorias por completo, e enviar responsibleIds substitui a lista de responsáveis. As medições são mantidas por rotas próprias em /metrics. Publica activity.updated no WebSocket. Requer UNIVERSITY_ADMIN, ACTION_MANAGER (ações) ou PROJECT_MANAGER (projetos).',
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
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Activity')

      await assertRoleCanManageActivity(request.auth!.role, current.id)

      const { categoryIds, responsibleIds, ...data } = request.body

      if (data.kind) assertRoleCanManageKind(request.auth!.role, data.kind)

      if (categoryIds) await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsiblesBelong(universityId, responsibleIds)

      const activity = await prisma.activity.update({
        where: { id: current.id },
        data: {
          ...data,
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

      return serializeActivity(activity)
    },
  )

  typed.put(
    '/:id/location',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'),
      schema: {
        tags: ['activities'],
        operationId: 'setActivityLocation',
        summary: 'Marca a atividade no mapa do campus',
        description:
          'Grava a posição do pin em porcentagem da imagem do mapa (0 a 100 em cada eixo), o que mantém a marcação correta em qualquer resolução. É a rota chamada quando o usuário clica no mapa do campus. Requer UNIVERSITY_ADMIN, ACTION_MANAGER (ações) ou PROJECT_MANAGER (projetos).',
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
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Activity')

      await assertRoleCanManageActivity(request.auth!.role, current.id)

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

      return serializeActivity(activity)
    },
  )

  typed.get(
    '/:id/records/export',
    {
      schema: {
        tags: ['activities'],
        operationId: 'exportActivityRecords',
        summary: 'Exporta os registros de uma atividade em CSV',
        description:
          'Devolve `text/csv` (não JSON) com as colunas recorded_at, metric_key, metric_label, unit, numeric_value, text_value, bool_value, source e note, ordenadas por data. Use from e to para limitar o período.',
        params: idParamsSchema,
        querystring: z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }),
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true, slug: true },
      })

      if (!activity) throw new NotFoundError('Activity')

      const records = await prisma.activityRecord.findMany({
        where: {
          activityId: activity.id,
          ...(request.query.from ? { recordedAt: { gte: request.query.from } } : {}),
          ...(request.query.to ? { recordedAt: { lte: request.query.to } } : {}),
        },
        include: { metric: { select: { key: true, label: true, unit: true } } },
        orderBy: { recordedAt: 'asc' },
      })

      const header =
        'recorded_at,metric_key,metric_label,unit,numeric_value,text_value,bool_value,source,note'
      const lines = records.map((record) =>
        [
          record.recordedAt.toISOString(),
          record.metric.key,
          record.metric.label,
          record.metric.unit,
          record.numericValue,
          record.textValue,
          record.boolValue,
          record.source,
          record.note,
        ]
          .map(csvCell)
          .join(','),
      )

      reply.header('content-type', 'text/csv; charset=utf-8')
      reply.header('content-disposition', `attachment; filename="${activity.slug}-records.csv"`)

      return `\ufeff${[header, ...lines].join('\r\n')}`
    },
  )
}
