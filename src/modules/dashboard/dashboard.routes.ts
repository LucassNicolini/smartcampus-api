import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { prisma } from '../../lib/prisma.js'
import { dashboardOverviewSchema } from '../../schemas/entities.js'
import { tenantErrors } from '../../schemas/responses.js'
import { movementSelect } from '../movements/movements.schemas.js'
import { serializeActivity, withMovementTotals } from '../activities/activities.service.js'

const overviewQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(365).default(30),
})

type SeriesRow = { bucket: Date; total: bigint; quantity: number | null }

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/overview',
    {
      schema: {
        tags: ['dashboard'],
        operationId: 'getDashboardOverview',
        summary: 'Indicadores consolidados da universidade',
        description:
          'Reúne em uma única chamada os totais de atividades, projetos, ações, atividades com pin no mapa, usuários ativos, categorias próprias e movimentações; a distribuição por status e por tipo; o ranking de categorias em uso; a série diária de movimentações do período (pela data informada em cada uma); as 5 atividades mais recentes e as 10 últimas movimentações lançadas. O parâmetro days aceita de 7 a 365 dias.',
        querystring: overviewQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: dashboardOverviewSchema,
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const since = new Date(Date.now() - request.query.days * 24 * 60 * 60 * 1000)

      const [
        activityTotal,
        byKind,
        byStatus,
        pinned,
        users,
        customCategories,
        movementsTotal,
        movementsInPeriod,
        recentActivities,
        recentMovements,
        topCategories,
        series,
      ] = await Promise.all([
        prisma.activity.count({ where: { universityId } }),
        prisma.activity.groupBy({ by: ['kind'], where: { universityId }, _count: { _all: true } }),
        prisma.activity.groupBy({
          by: ['status'],
          where: { universityId },
          _count: { _all: true },
        }),
        prisma.activity.count({
          where: { universityId, mapX: { not: null }, mapY: { not: null } },
        }),
        prisma.user.count({ where: { universityId, isActive: true } }),
        prisma.category.count({ where: { universityId } }),
        prisma.activityMovement.count({ where: { activity: { universityId } } }),
        prisma.activityMovement.count({
          where: { activity: { universityId }, movedAt: { gte: since } },
        }),
        prisma.activity.findMany({
          where: { universityId },
          orderBy: { createdAt: 'desc' },
          take: 5,
          include: {
            categories: {
              include: {
                category: {
                  select: { id: true, name: true, colorHex: true, iconUrl: true, slug: true },
                },
              },
            },
            _count: { select: { movements: true } },
          },
        }),
        prisma.activityMovement.findMany({
          where: { activity: { universityId } },
          orderBy: [{ movedAt: 'desc' }, { createdAt: 'desc' }],
          take: 10,
          select: {
            ...movementSelect,
            activity: { select: { id: true, slug: true, title: true } },
          },
        }),
        prisma.category.findMany({
          where: {
            OR: [{ universityId }, { universityId: null, isSystem: true }],
            activities: { some: { activity: { universityId } } },
          },
          select: {
            id: true,
            name: true,
            slug: true,
            colorHex: true,
            iconUrl: true,
            sdgNumber: true,
            _count: { select: { activities: { where: { activity: { universityId } } } } },
          },
        }),
        prisma.$queryRaw<SeriesRow[]>`
          SELECT date_trunc('day', m."movedAt") AS bucket, COUNT(*) AS total, SUM(m."quantity") AS quantity
          FROM "ActivityMovement" m
          INNER JOIN "Activity" a ON a."id" = m."activityId"
          WHERE a."universityId" = ${universityId}::uuid AND m."movedAt" >= ${since}
          GROUP BY 1
          ORDER BY 1 ASC
        `,
      ])

      return {
        period: { days: request.query.days, since: since.toISOString() },
        totals: {
          activities: activityTotal,
          projects: byKind.find((item) => item.kind === 'PROJECT')?._count._all ?? 0,
          actions: byKind.find((item) => item.kind === 'ACTION')?._count._all ?? 0,
          pinnedOnMap: pinned,
          users,
          customCategories,
          movements: movementsTotal,
          movementsInPeriod,
        },
        byStatus: byStatus.map((item) => ({ status: item.status, total: item._count._all })),
        byKind: byKind.map((item) => ({ kind: item.kind, total: item._count._all })),
        topCategories: topCategories
          .map((category) => ({
            id: category.id,
            name: category.name,
            slug: category.slug,
            colorHex: category.colorHex,
            iconUrl: category.iconUrl,
            sdgNumber: category.sdgNumber,
            total: category._count.activities,
          }))
          .sort((a, b) => b.total - a.total),
        movementsSeries: series.map((row) => ({
          bucket: row.bucket.toISOString(),
          total: Number(row.total),
          quantity: Number(row.quantity ?? 0),
        })),
        recentActivities: await withMovementTotals(recentActivities.map(serializeActivity)),
        recentMovements,
      }
    },
  )
}
