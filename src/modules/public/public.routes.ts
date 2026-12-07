import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { categoryReferenceFilter, csvListSchema } from '../../schemas/common.js'
import {
  publicActivityDetailSchema,
  publicActivityListItemSchema,
  publicCategorySchema,
  movementSeriesSchema,
  publicMovementSchema,
  publicUniversityListItemSchema,
  publicUniversitySchema,
} from '../../schemas/entities.js'
import { collection, errorResponses } from '../../schemas/responses.js'
import {
  serializeActivity,
  withMovementTotal,
  withMovementTotals,
} from '../activities/activities.service.js'
import { buildMovementSeries } from '../movements/movements.service.js'

const universityParamsSchema = z.object({ university: z.string().min(1) })

const activityParamsSchema = universityParamsSchema.extend({ activity: z.string().min(1) })

const activityTypeQuerySchema = z.enum(['PROJECT', 'ACTION']).optional()

const mapQuerySchema = z.object({
  search: z.string().max(180).optional(),
  categories: csvListSchema,
  type: activityTypeQuerySchema,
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
      city: true,
      state: true,
      mapImageUrl: true,
      mapDescription: true,
    },
  })

  if (!university) throw new NotFoundError('Universidade não encontrada.')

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
          'Devolve os dados da universidade e a imagem do mapa do campus usada para posicionar os pins. Universidades inativas devolvem 404.',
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
          'Devolve apenas as categorias que têm ao menos uma atividade pública no mapa desta universidade, cada uma com o total de atividades. Categorias sem atividade ficam fora da lista para não poluir a barra de filtros. O total considera as mesmas atividades exibidas no mapa (isPublic = true e status diferente de DRAFT) e, quando type é informado, só as daquele tipo; categorias sem atividade do tipo ficam fora.',
        params: universityParamsSchema,
        querystring: z.object({ type: activityTypeQuerySchema }),
        response: {
          200: collection(publicCategorySchema),
          ...errorResponses(404, 429),
        },
      },
    },
    async (request) => {
      const university = await findUniversityBySlug(request.params.university)

      const { type } = request.query

      const mappedActivity = {
        universityId: university.id,
        isPublic: true,
        status: { not: 'DRAFT' },
        ...(type ? { type } : {}),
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
        orderBy: [{ isSystem: 'desc' }, { sdgNumber: 'asc' }, { name: 'asc' }],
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
          'Devolve a universidade e as atividades públicas (isPublic = true e status diferente de DRAFT), com pin, categorias, link externo (projetos) e total movimentado (ações). Filtra por texto, tipo e por categorias (ids ou slugs separados por vírgula). Só aparecem atividades da universidade informada na URL.',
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
      const { search, categories, type } = request.query

      const activities = await prisma.activity.findMany({
        where: {
          universityId: university.id,
          isPublic: true,
          status: { not: 'DRAFT' },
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
          description: true,
          type: true,
          status: true,
          locationLabel: true,
          mapX: true,
          mapY: true,
          startDate: true,
          endDate: true,
          externalUrl: true,
          categories: { include: { category: { select: publicCategorySelect } } },
          _count: { select: { movements: true } },
        },
        orderBy: { title: 'asc' },
      })

      return {
        university,
        data: await withMovementTotals(activities.map(serializeActivity)),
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
          'Devolve a universidade e a atividade com descrição, categorias, link externo (projetos), total movimentado (ações) e responsáveis (apenas o nome). Atividades privadas, em rascunho ou de outra universidade devolvem 404.',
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
          type: true,
          status: true,
          locationLabel: true,
          mapX: true,
          mapY: true,
          startDate: true,
          endDate: true,
          externalUrl: true,
          createdAt: true,
          updatedAt: true,
          responsibles: {
            orderBy: { user: { name: 'asc' } },
            include: { user: { select: { name: true } } },
          },
          categories: { include: { category: { select: publicCategorySelect } } },
          _count: { select: { movements: true } },
        },
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')

      return { university, activity: await withMovementTotal(serializeActivity(activity)) }
    },
  )

  typed.get(
    '/universities/:university/activities/:activity/movements',
    {
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        operationId: 'listPublicActivityMovements',
        summary: 'Movimentações públicas de uma ação',
        description:
          'Devolve as movimentações da ação, da data mais recente para a mais antiga, a soma de todas as quantidades e a série diária usada nos gráficos. O limite padrão é 50 e o máximo 200. Use offset para consultar o restante do histórico. Combine com o canal WebSocket `activity:<id>` para receber movement.created em tempo real.',
        params: activityParamsSchema,
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        }),
        response: {
          200: collection(publicMovementSchema).extend({
            total: z.number().int().describe('Quantidade de movimentações da ação'),
            totalQuantity: z.number().describe('Soma das quantidades movimentadas'),
            series: movementSeriesSchema,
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
          type: 'ACTION',
          isPublic: true,
          status: { not: 'DRAFT' },
        },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Atividade não encontrada.')

      const where = { activityId: activity.id }

      const [data, summary, series] = await Promise.all([
        prisma.activityMovement.findMany({
          where,
          orderBy: [{ movedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          take: request.query.limit,
          skip: request.query.offset,
          select: { id: true, name: true, description: true, quantity: true, movedAt: true },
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
        total: summary._count._all,
        totalQuantity: summary._sum.quantity ?? 0,
        series,
      }
    },
  )
}
