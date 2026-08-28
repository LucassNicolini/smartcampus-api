import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildMeta, idParamsSchema, paginationSchema, skipTake } from '../../schemas/common.js'
import { publish } from '../../ws/hub.js'
import { createActivityRecords, findActivityForScope } from './records.service.js'

const valueSchema = z.union([z.number(), z.string(), z.boolean()])

const recordItemBaseSchema = z.object({
  metricId: z.string().uuid().optional(),
  metricKey: z.string().min(1).max(60).optional(),
  value: valueSchema,
  recordedAt: z.coerce.date().optional(),
  note: z.string().max(500).optional().nullable(),
  metadata: z.record(z.unknown()).optional().nullable(),
})

const recordItemSchema = recordItemBaseSchema.refine(
  (data) => Boolean(data.metricId ?? data.metricKey),
  { message: 'Provide metricId or metricKey' },
)

const createRecordSchema = recordItemBaseSchema
  .partial()
  .extend({
    activityId: z.string().uuid().optional(),
    activitySlug: z.string().min(1).optional(),
    records: z.array(recordItemSchema).min(1).max(500).optional(),
  })
  .refine((data) => Boolean(data.activityId ?? data.activitySlug), {
    message: 'Provide activityId or activitySlug',
  })

const updateRecordSchema = z.object({
  value: valueSchema.optional(),
  recordedAt: z.coerce.date().optional(),
  note: z.string().max(500).optional().nullable(),
})

const listRecordsQuerySchema = paginationSchema.extend({
  activityId: z.string().uuid().optional(),
  activitySlug: z.string().optional(),
  metricId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  source: z.enum(['MANUAL', 'DEVICE', 'IMPORT']).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
})

export async function recordsRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      schema: {
        tags: ['records'],
        summary: 'List activity records of the current university',
        querystring: listRecordsQuerySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { page, perPage, activityId, activitySlug, metricId, from, to, source, order } =
        request.query
      const pagination = { page, perPage }

      const where: Prisma.ActivityRecordWhereInput = {
        activity: {
          universityId,
          ...(activityId ? { id: activityId } : {}),
          ...(activitySlug ? { slug: activitySlug } : {}),
        },
        ...(metricId ? { metricId } : {}),
        ...(source ? { source } : {}),
        ...(from || to
          ? { recordedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      }

      const [data, total] = await Promise.all([
        prisma.activityRecord.findMany({
          where,
          include: {
            metric: { select: { id: true, key: true, label: true, unit: true, valueType: true } },
            activity: { select: { id: true, slug: true, title: true } },
            createdBy: { select: { id: true, name: true } },
          },
          orderBy: { recordedAt: order },
          ...skipTake(pagination),
        }),
        prisma.activityRecord.count({ where }),
      ])

      return { data, meta: buildMeta(total, pagination) }
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
      schema: {
        tags: ['records'],
        summary: 'Create one or many records for an activity',
        body: createRecordSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()
      const body = request.body

      const activity = await findActivityForScope({
        universityId,
        activityId: body.activityId,
        activitySlug: body.activitySlug,
      })

      const items =
        body.records ??
        (body.value !== undefined
          ? [
              {
                metricId: body.metricId,
                metricKey: body.metricKey,
                value: body.value,
                recordedAt: body.recordedAt,
                note: body.note,
                metadata: body.metadata,
              },
            ]
          : [])

      if (items.length === 0) {
        return reply.status(422).send({
          code: 'VALIDATION_ERROR',
          message: 'Provide a value or a list of records',
        })
      }

      const created = await createActivityRecords({
        activityId: activity.id,
        universityId,
        records: items,
        source: 'MANUAL',
        createdById: request.auth!.userId,
      })

      return reply.status(201).send({ data: created })
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['records'],
        summary: 'Update a record',
        params: idParamsSchema,
        body: updateRecordSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.activityRecord.findFirst({
        where: { id: request.params.id, activity: { universityId } },
        include: { metric: { select: { valueType: true } } },
      })

      if (!current) throw new NotFoundError('Record')

      const { value, ...rest } = request.body

      const valueColumns =
        value === undefined
          ? {}
          : current.metric.valueType === 'BOOLEAN'
            ? { boolValue: Boolean(value), numericValue: value ? 1 : 0 }
            : current.metric.valueType === 'TEXT'
              ? { textValue: String(value) }
              : { numericValue: Number(value) }

      const record = await prisma.activityRecord.update({
        where: { id: current.id },
        data: { ...rest, ...valueColumns },
      })

      publish({
        event: 'record.updated',
        universityId,
        activityId: current.activityId,
        payload: { id: record.id, activityId: current.activityId },
      })

      return record
    },
  )

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['records'],
        summary: 'Delete a record',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.activityRecord.findFirst({
        where: { id: request.params.id, activity: { universityId } },
        select: { id: true, activityId: true },
      })

      if (!current) throw new NotFoundError('Record')

      await prisma.activityRecord.delete({ where: { id: current.id } })

      publish({
        event: 'record.deleted',
        universityId,
        activityId: current.activityId,
        payload: { id: current.id, activityId: current.activityId },
      })

      return reply.status(204).send()
    },
  )
}

export async function ingestRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticateIngest)

  typed.post(
    '/records',
    {
      config: { rateLimit: { max: 1200, timeWindow: '1 minute' } },
      schema: {
        tags: ['ingest'],
        summary: 'Send device measurements using an ingest token',
        body: createRecordSchema,
        security: [{ ingestKey: [] }],
      },
    },
    async (request, reply) => {
      const ingest = request.ingest!
      const body = request.body

      const activity = await findActivityForScope({
        universityId: ingest.universityId,
        activityId: body.activityId,
        activitySlug: body.activitySlug,
      })

      if (ingest.activityId && ingest.activityId !== activity.id) {
        throw new ForbiddenError('This token can only send records to its own activity')
      }

      const items =
        body.records ??
        (body.value !== undefined
          ? [
              {
                metricId: body.metricId,
                metricKey: body.metricKey,
                value: body.value,
                recordedAt: body.recordedAt,
                note: body.note,
                metadata: body.metadata,
              },
            ]
          : [])

      if (items.length === 0) {
        return reply.status(422).send({
          code: 'VALIDATION_ERROR',
          message: 'Provide a value or a list of records',
        })
      }

      const created = await createActivityRecords({
        activityId: activity.id,
        universityId: ingest.universityId,
        records: items,
        source: 'DEVICE',
      })

      return reply.status(201).send({ created: created.length })
    },
  )
}
