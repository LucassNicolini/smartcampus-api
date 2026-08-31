import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { categoryReferenceFilter, csvListSchema } from '../../schemas/common.js'
import {
  activityDashboardSchema,
  publicActivityDetailSchema,
  publicActivityListItemSchema,
  publicActivityRecordSchema,
  publicCategorySchema,
  publicUniversityListItemSchema,
  publicUniversitySchema,
} from '../../schemas/entities.js'
import { collection, errorResponses } from '../../schemas/responses.js'
import { buildActivityDashboard } from '../activities/activity-dashboard.js'
import { dashboardQuerySchema } from '../activities/activities.schemas.js'
import { serializeActivity } from '../activities/activities.service.js'

const universityParamsSchema = z.object({ university: z.string().min(1) })

const activityParamsSchema = universityParamsSchema.extend({ activity: z.string().min(1) })

const mapQuerySchema = z.object({
  search: z.string().max(180).optional(),
  categories: csvListSchema,
  kind: z.enum(['PROJECT', 'ACTION']).optional(),
})

const publicCategorySelect = {
  id: true,
  slug: true,
  name: true,
  colorHex: true,
  iconUrl: true,
  sdgNumber: true,
  isSystem: true,
} satisfies Prisma.CategorySelect

async function findUniversityBySlug(slug: string) {
  const university = await prisma.university.findFirst({
    where: { slug, isActive: true },
    select: {
      id: true,
      slug: true,
      name: true,
      acronym: true,
      city: true,
      state: true,
      country: true,
      logoUrl: true,
      primaryColor: true,
      mapImageUrl: true,
      mapImageWidth: true,
      mapImageHeight: true,
      mapDescription: true,
      websiteUrl: true,
    },
  })

  if (!university) throw new NotFoundError('University')

  return university
}

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get(
    '/universities',
    {
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'listPublicUniversities',
        summary: 'Lista as universidades ativas',
        description:
          'Rota aberta, sem autenticação. Use o slug devolvido aqui para montar as demais rotas públicas e o endereço do mapa público de cada instituição.',
        response: {
          200: collection(publicUniversityListItemSchema),
          ...errorResponses(429),
        },
      },
    },
    async () => {
      const data = await prisma.university.findMany({
        where: { isActive: true },
        select: {
          id: true,
          slug: true,
          name: true,
          acronym: true,
          logoUrl: true,
          primaryColor: true,
          city: true,
          state: true,
          _count: { select: { activities: true } },
        },
        orderBy: { name: 'asc' },
      })

      return { data }
    },
  )

  typed.get(
    '/universities/:university',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'getPublicUniversity',
        summary: 'Perfil público e mapa do campus de uma universidade',
        description:
          'Devolve identidade visual e a imagem do mapa do campus com as dimensões originais, usadas para posicionar os pins. Universidades inativas devolvem 404.',
        params: universityParamsSchema,
        response: {
          200: publicUniversitySchema,
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => findUniversityBySlug(request.params.university),
  )

  typed.get(
    '/universities/:university/categories',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'listPublicCategories',
        summary: 'Categorias disponíveis para filtrar o mapa público',
        description:
          'Devolve apenas as categorias que têm ao menos uma atividade pública no mapa desta universidade, cada uma com o total de atividades. Categorias sem atividade ficam fora da lista para não poluir a barra de filtros. O total considera as mesmas atividades exibidas no mapa (isPublic = true e status diferente de DRAFT).',
        params: universityParamsSchema,
        response: {
          200: collection(publicCategorySchema),
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)

      const mappedActivity = {
        universityId: university.id,
        isPublic: true,
        status: { not: 'DRAFT' },
      } satisfies Prisma.ActivityWhereInput

      const categories = await prisma.category.findMany({
        where: {
          isActive: true,
          OR: [{ universityId: university.id }, { universityId: null, isSystem: true }],
          activities: { some: { activity: mappedActivity } },
        },
        select: {
          ...publicCategorySelect,
          _count: { select: { activities: { where: { activity: mappedActivity } } } },
        },
        orderBy: [{ isSystem: 'desc' }, { sdgNumber: 'asc' }, { position: 'asc' }, { name: 'asc' }],
      })

      return {
        data: categories.map((category) => ({
          id: category.id,
          slug: category.slug,
          name: category.name,
          colorHex: category.colorHex,
          iconUrl: category.iconUrl,
          sdgNumber: category.sdgNumber,
          isSystem: category.isSystem,
          total: category._count.activities,
        })),
      }
    },
  )

  typed.get(
    '/universities/:university/activities',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'listPublicActivities',
        summary: 'Atividades públicas de uma universidade para o mapa',
        description:
          'Devolve a universidade e as atividades públicas (isPublic = true e status diferente de DRAFT), com pin, categorias e medições. Filtra por texto e por categorias (ids ou slugs separados por vírgula). Só aparecem atividades da universidade informada na URL.',
        params: universityParamsSchema,
        querystring: mapQuerySchema,
        response: {
          200: z.object({
            university: publicUniversitySchema,
            data: z.array(publicActivityListItemSchema),
          }),
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)
      const { search, categories, kind } = request.query

      const activities = await prisma.activity.findMany({
        where: {
          universityId: university.id,
          isPublic: true,
          status: { not: 'DRAFT' },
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
          ...(search
            ? {
                OR: [
                  { title: { contains: search, mode: 'insensitive' } },
                  { summary: { contains: search, mode: 'insensitive' } },
                  { locationLabel: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          slug: true,
          title: true,
          summary: true,
          kind: true,
          status: true,
          coverImageUrl: true,
          locationLabel: true,
          mapX: true,
          mapY: true,
          startDate: true,
          endDate: true,
          categories: { include: { category: { select: publicCategorySelect } } },
          metrics: {
            orderBy: [{ position: 'asc' }],
            select: { id: true, key: true, label: true, unit: true, colorHex: true },
          },
          _count: { select: { records: true } },
        },
        orderBy: { title: 'asc' },
      })

      return {
        university,
        data: activities.map(serializeActivity),
      }
    },
  )

  typed.get(
    '/universities/:university/activities/:activity',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'getPublicActivity',
        summary: 'Detalhe público de uma atividade',
        description:
          'Devolve a universidade e a atividade com descrição, categorias, medições configuradas e responsáveis (apenas nome e cargo). Atividades privadas, em rascunho ou de outra universidade devolvem 404.',
        params: activityParamsSchema,
        response: {
          200: z.object({
            university: publicUniversitySchema,
            activity: publicActivityDetailSchema,
          }),
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)

      const activity = await prisma.activity.findFirst({
        where: {
          universityId: university.id,
          slug: request.params.activity,
          isPublic: true,
          status: { not: 'DRAFT' },
        },
        select: {
          id: true,
          slug: true,
          title: true,
          summary: true,
          description: true,
          kind: true,
          status: true,
          coverImageUrl: true,
          locationLabel: true,
          mapX: true,
          mapY: true,
          startDate: true,
          endDate: true,
          createdAt: true,
          updatedAt: true,
          responsibles: {
            orderBy: { user: { name: 'asc' } },
            include: { user: { select: { name: true, jobTitle: true, avatarUrl: true } } },
          },
          categories: { include: { category: { select: publicCategorySelect } } },
          metrics: {
            orderBy: [{ position: 'asc' }],
            select: {
              id: true,
              key: true,
              label: true,
              description: true,
              unit: true,
              valueType: true,
              aggregation: true,
              chartType: true,
              colorHex: true,
              targetValue: true,
            },
          },
          _count: { select: { records: true } },
        },
      })

      if (!activity) throw new NotFoundError('Activity')

      return { university, activity: serializeActivity(activity) }
    },
  )

  typed.get(
    '/universities/:university/activities/:activity/dashboard',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'getPublicActivityDashboard',
        summary: 'Dados do dashboard público de uma atividade',
        description:
          'Mesma consolidação da rota autenticada, sem exigir login. Combine com o canal WebSocket `activity:<id>` (liberado para atividades públicas) para atualizar os gráficos em tempo real.',
        params: activityParamsSchema,
        querystring: dashboardQuerySchema,
        response: {
          200: activityDashboardSchema,
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)

      const activity = await prisma.activity.findFirst({
        where: {
          universityId: university.id,
          slug: request.params.activity,
          isPublic: true,
          status: { not: 'DRAFT' },
        },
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

  typed.get(
    '/universities/:university/activities/:activity/records',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'listPublicActivityRecords',
        summary: 'Últimos registros públicos de uma atividade',
        description:
          'Devolve os registros mais recentes, do mais novo para o mais antigo, com a medição correspondente. O limite padrão é 20 e o máximo 100.',
        params: activityParamsSchema,
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
        response: {
          200: collection(publicActivityRecordSchema),
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)

      const activity = await prisma.activity.findFirst({
        where: {
          universityId: university.id,
          slug: request.params.activity,
          isPublic: true,
          status: { not: 'DRAFT' },
        },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Activity')

      const data = await prisma.activityRecord.findMany({
        where: { activityId: activity.id },
        orderBy: { recordedAt: 'desc' },
        take: request.query.limit,
        select: {
          id: true,
          numericValue: true,
          textValue: true,
          boolValue: true,
          recordedAt: true,
          source: true,
          note: true,
          metric: { select: { id: true, key: true, label: true, unit: true, colorHex: true } },
        },
      })

      return { data }
    },
  )
}
