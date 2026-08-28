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
  assertResponsibleBelongs,
  resolveMetricsInput,
  serializeActivity,
} from './activities.service.js'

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
        summary: 'List activities of the current university',
        querystring: listActivitiesQuerySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { page, perPage, search, kind, status, categories, onlyWithLocation, isPublic, sort } =
        request.query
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
        summary: 'Activities with campus coordinates for the map view',
        querystring: listActivitiesQuerySchema.pick({ search: true, categories: true, kind: true }),
        security: [{ bearerAuth: [] }],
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
        summary: 'Find an activity by slug inside the current university',
        params: slugParamsSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Find an activity by id inside the current university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Aggregated dashboard data of an activity',
        params: idParamsSchema,
        querystring: dashboardQuerySchema,
        security: [{ bearerAuth: [] }],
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
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['activities'],
        summary: 'Create an activity (project or action)',
        body: createActivitySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()
      const { categoryIds, metrics, ...data } = request.body

      await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsibleBelongs(universityId, data.responsibleId)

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
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['activities'],
        summary: 'Update an activity',
        params: idParamsSchema,
        body: updateActivitySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activity.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Activity')

      const { categoryIds, ...data } = request.body

      if (categoryIds) await assertCategoriesAvailable(universityId, categoryIds)
      await assertResponsibleBelongs(universityId, data.responsibleId)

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
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['activities'],
        summary: 'Pin the activity on the campus map',
        params: idParamsSchema,
        body: locationSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activity.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Activity')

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

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['activities'],
        summary: 'Delete an activity',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.activity.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Activity')

      await prisma.activity.delete({ where: { id: current.id } })

      publish({
        event: 'activity.deleted',
        universityId,
        activityId: current.id,
        payload: { id: current.id },
      })

      return reply.status(204).send()
    },
  )

  typed.get(
    '/:id/records/export',
    {
      schema: {
        tags: ['activities'],
        summary: 'Export the records of an activity as CSV',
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
          JSON.stringify(record.metric.label),
          record.metric.unit ?? '',
          record.numericValue ?? '',
          record.textValue ? JSON.stringify(record.textValue) : '',
          record.boolValue === null ? '' : String(record.boolValue),
          record.source,
          record.note ? JSON.stringify(record.note) : '',
        ].join(','),
      )

      reply.header('content-type', 'text/csv; charset=utf-8')
      reply.header('content-disposition', `attachment; filename="${activity.slug}-records.csv"`)

      return [header, ...lines].join('\n')
    },
  )
}
