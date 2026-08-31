import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildMeta, idParamsSchema, paginationSchema, skipTake } from '../../schemas/common.js'
import {
  activityRecordCreatedSchema,
  activityRecordListItemSchema,
  activityRecordSchema,
} from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  noContentSchema,
  paginated,
  tenantErrors,
} from '../../schemas/responses.js'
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
        operationId: 'listRecords',
        summary: 'Lista os registros das atividades da universidade',
        description:
          'Filtra por atividade (id ou slug), medição, período (from e to) e origem (MANUAL, DEVICE ou IMPORT). A ordenação padrão é do mais recente para o mais antigo.',
        querystring: listRecordsQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(activityRecordListItemSchema),
          ...tenantErrors,
        },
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
        operationId: 'createRecords',
        summary: 'Cria um registro ou um lote de registros',
        description:
          'Identifique a atividade por activityId ou activitySlug e a medição por metricId ou metricKey. Envie value para um único registro ou records[] para um lote de até 500. O valor é gravado na coluna compatível com o valueType da medição (número, booleano ou texto) e recordedAt assume a data atual quando omitido. Cada gravação publica record.created no WebSocket, o que atualiza os dashboards. Requer UNIVERSITY_ADMIN ou EDITOR.',
        body: createRecordSchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: collection(activityRecordCreatedSchema),
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'updateRecord',
        summary: 'Atualiza um registro',
        description:
          'Permite corrigir o valor, a data da medição e a observação. O valor é convertido conforme o valueType da medição. Publica record.updated no WebSocket. Requer UNIVERSITY_ADMIN ou EDITOR.',
        params: idParamsSchema,
        body: updateRecordSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityRecordSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'deleteRecord',
        summary: 'Remove um registro',
        description:
          'Publica record.deleted no WebSocket para que os dashboards recalculem. Requer UNIVERSITY_ADMIN ou EDITOR.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          204: noContentSchema,
          ...errorResponses(401, 403, 404, 429),
        },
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

      return reply.status(204).send(null)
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
        operationId: 'ingestRecords',
        summary: 'Recebe medições de dispositivos IoT',
        description: `Autenticada pelo header \`x-api-key\` com o token de ingestão (\`sc_<prefixo>_<segredo>\`), criado em POST /ingest-tokens. Não usa JWT.

A universidade vem do próprio token, então o dispositivo só consegue gravar na instituição dele; tokens restritos a uma atividade só aceitam registros dela. Os registros entram com source DEVICE e publicam record.created no WebSocket.

Exemplo de envio único:

\`\`\`json
{ "activitySlug": "captacao-de-chuva-bloco-a", "metricKey": "rainfall", "value": 12.4 }
\`\`\`

Exemplo de lote:

\`\`\`json
{
  "activitySlug": "monitoramento-de-energia-do-campus",
  "records": [
    { "metricKey": "electricity-consumption", "value": 934.2 },
    { "metricKey": "energy-generation", "value": 612.8, "recordedAt": "2026-08-28T13:00:00.000Z" }
  ]
}
\`\`\``,
        body: createRecordSchema,
        security: [{ ingestKey: [] }],
        response: {
          201: z
            .object({ created: z.number().int().describe('Registros gravados') })
            .describe('Medições recebidas'),
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
