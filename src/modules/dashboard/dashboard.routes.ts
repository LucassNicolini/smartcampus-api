import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { prisma } from '../../lib/prisma.js'
import { serializeActivity } from '../activities/activities.service.js'

const overviewQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(365).default(30),
})

type SeriesRow = { bucket: Date; total: bigint }

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/overview',
    {
      schema: {
        tags: ['dashboard'],
        summary: 'Consolidated indicators of the current university',
        querystring: overviewQuerySchema,
        security: [{ bearerAuth: [] }],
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
        recordsTotal,
        recordsInPeriod,
        recentActivities,
        recentRecords,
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
        prisma.activityRecord.count({ where: { activity: { universityId } } }),
        prisma.activityRecord.count({
          where: { activity: { universityId }, recordedAt: { gte: since } },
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
            _count: { select: { records: true } },
          },
        }),
        prisma.activityRecord.findMany({
          where: { activity: { universityId } },
          orderBy: { recordedAt: 'desc' },
          take: 10,
          include: {
            metric: { select: { key: true, label: true, unit: true } },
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
          SELECT date_trunc('day', r."recordedAt") AS bucket, COUNT(*) AS total
          FROM "ActivityRecord" r
          INNER JOIN "Activity" a ON a."id" = r."activityId"
          WHERE a."universityId" = ${universityId}::uuid AND r."recordedAt" >= ${since}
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
          records: recordsTotal,
          recordsInPeriod,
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
        recordsSeries: series.map((row) => ({
          bucket: row.bucket.toISOString(),
          total: Number(row.total),
        })),
        recentActivities: recentActivities.map(serializeActivity),
        recentRecords,
      }
    },
  )
}
