import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug, slugify } from '../../lib/slug.js'
import { hexColorSchema, idParamsSchema } from '../../schemas/common.js'
import { publish } from '../../ws/hub.js'
import {
  activityMetricInputSchema,
  metricAggregationSchema,
  metricChartTypeSchema,
  metricValueTypeSchema,
} from '../activities/activities.schemas.js'
import { resolveMetricsInput } from '../activities/activities.service.js'
import { defaultMetricTemplates } from './default-templates.js'

const templateBodySchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  unit: z.string().max(30).optional().nullable(),
  valueType: metricValueTypeSchema.default('NUMBER'),
  aggregation: metricAggregationSchema.default('SUM'),
  chartType: metricChartTypeSchema.default('LINE'),
  colorHex: hexColorSchema.default('#0f766e'),
  isActive: z.boolean().default(true),
})

const activityParamsSchema = z.object({ activityId: z.string().uuid() })

const updateMetricSchema = activityMetricInputSchema.partial().omit({ templateId: true })

export async function metricsRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/templates',
    {
      schema: {
        tags: ['metrics'],
        summary: 'List the measurement types configured for the university',
        querystring: z.object({ search: z.string().max(120).optional() }),
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const data = await prisma.metricTemplate.findMany({
        where: {
          universityId,
          ...(request.query.search
            ? { name: { contains: request.query.search, mode: 'insensitive' } }
            : {}),
        },
        orderBy: { name: 'asc' },
        include: { _count: { select: { metrics: true } } },
      })

      return { data }
    },
  )

  typed.post(
    '/templates',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['metrics'],
        summary: 'Create a measurement type for the university',
        body: templateBodySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const slug = await buildUniqueSlug(request.body.name, async (candidate) => {
        const found = await prisma.metricTemplate.findFirst({
          where: { universityId, slug: candidate },
        })
        return Boolean(found)
      })

      const template = await prisma.metricTemplate.create({
        data: { ...request.body, slug, universityId },
      })

      return reply.status(201).send(template)
    },
  )

  typed.post(
    '/templates/restore-defaults',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['metrics'],
        summary: 'Recreate the default measurement types for the university',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const result = await prisma.metricTemplate.createMany({
        data: defaultMetricTemplates.map((template) => ({ ...template, universityId })),
        skipDuplicates: true,
      })

      return { created: result.count }
    },
  )

  typed.patch(
    '/templates/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['metrics'],
        summary: 'Update a measurement type',
        params: idParamsSchema,
        body: templateBodySchema.partial(),
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.metricTemplate.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Measurement type')

      return prisma.metricTemplate.update({ where: { id: current.id }, data: request.body })
    },
  )

  typed.delete(
    '/templates/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['metrics'],
        summary: 'Delete a measurement type',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.metricTemplate.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Measurement type')

      await prisma.metricTemplate.delete({ where: { id: current.id } })

      return reply.status(204).send()
    },
  )

  typed.get(
    '/activity/:activityId',
    {
      schema: {
        tags: ['metrics'],
        summary: 'List the measurement configuration of an activity',
        params: activityParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { id: request.params.activityId, universityId },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Activity')

      const data = await prisma.activityMetric.findMany({
        where: { activityId: activity.id },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        include: { _count: { select: { records: true } } },
      })

      return { data }
    },
  )

  typed.post(
    '/activity/:activityId',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['metrics'],
        summary: 'Add a measurement type to an activity',
        params: activityParamsSchema,
        body: activityMetricInputSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const activity = await prisma.activity.findFirst({
        where: { id: request.params.activityId, universityId },
        select: { id: true },
      })

      if (!activity) throw new NotFoundError('Activity')

      const [resolved] = await resolveMetricsInput(universityId, [request.body])

      if (!resolved) throw new NotFoundError('Measurement type')

      const existingKeys = await prisma.activityMetric.findMany({
        where: { activityId: activity.id },
        select: { key: true },
      })

      const taken = new Set(existingKeys.map((metric) => metric.key))
      let key = resolved.key
      let attempt = 1

      while (taken.has(key)) {
        attempt += 1
        key = `${slugify(resolved.key)}-${attempt}`
      }

      const metric = await prisma.activityMetric.create({
        data: { ...resolved, key, activity: { connect: { id: activity.id } } },
      })

      publish({
        event: 'metric.created',
        universityId,
        activityId: activity.id,
        payload: { id: metric.id },
      })

      return reply.status(201).send(metric)
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['metrics'],
        summary: 'Update the configuration of an activity measurement',
        params: idParamsSchema,
        body: updateMetricSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activityMetric.findFirst({
        where: { id: request.params.id, activity: { universityId } },
        select: { id: true, activityId: true },
      })

      if (!current) throw new NotFoundError('Activity measurement')

      const metric = await prisma.activityMetric.update({
        where: { id: current.id },
        data: request.body,
      })

      publish({
        event: 'metric.updated',
        universityId,
        activityId: current.activityId,
        payload: { id: metric.id },
      })

      return metric
    },
  )

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['metrics'],
        summary: 'Remove a measurement from an activity',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.activityMetric.findFirst({
        where: { id: request.params.id, activity: { universityId } },
        select: { id: true, activityId: true },
      })

      if (!current) throw new NotFoundError('Activity measurement')

      await prisma.activityMetric.delete({ where: { id: current.id } })

      publish({
        event: 'metric.deleted',
        universityId,
        activityId: current.activityId,
        payload: { id: current.id },
      })

      return reply.status(204).send()
    },
  )
}
