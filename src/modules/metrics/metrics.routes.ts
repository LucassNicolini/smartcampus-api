import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug, slugify } from '../../lib/slug.js'
import { hexColorSchema, idParamsSchema } from '../../schemas/common.js'
import {
  activityMetricSchema,
  activityMetricWithCountSchema,
  metricTemplateSchema,
  metricTemplateWithCountSchema,
} from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  noContentSchema,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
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
        operationId: 'listMetricTemplates',
        summary: 'Lista o catálogo de tipos de medição da universidade',
        description:
          'O catálogo é criado com 12 tipos padrão (chuva, consumo e geração de energia, vento, temperatura, umidade, água, resíduos, lixo eletrônico, CO2 evitado, participantes e mudas plantadas) quando a universidade é cadastrada, e pode ser estendido livremente. O campo _count.metrics mostra em quantas atividades o tipo já é usado.',
        querystring: z.object({ search: z.string().max(120).optional() }),
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(metricTemplateWithCountSchema),
          ...tenantErrors,
        },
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
        operationId: 'createMetricTemplate',
        summary: 'Cria um tipo de medição no catálogo',
        description:
          'O slug é gerado a partir do nome e vira a chave sugerida da medição nas atividades. valueType define o formato aceito no registro, aggregation como os valores são consolidados e chartType o gráfico sugerido. Requer UNIVERSITY_ADMIN ou EDITOR.',
        body: templateBodySchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: metricTemplateSchema,
          ...errorResponses(401, 403, 409, 422, 429),
        },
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
        operationId: 'restoreDefaultMetricTemplates',
        summary: 'Recria os tipos de medição padrão',
        description:
          'Insere novamente os 12 tipos padrão que estiverem faltando, sem duplicar nem sobrescrever os já existentes. Devolve quantos foram criados. Requer UNIVERSITY_ADMIN.',
        security: [{ bearerAuth: [] }],
        response: {
          200: z
            .object({ created: z.number().int().describe('Tipos de medição criados agora') })
            .describe('Resultado da restauração'),
          ...tenantErrors,
        },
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
        operationId: 'updateMetricTemplate',
        summary: 'Atualiza um tipo de medição do catálogo',
        description:
          'Alterar o tipo no catálogo não muda as medições já configuradas nas atividades, que guardam a própria cópia da configuração. Requer UNIVERSITY_ADMIN ou EDITOR.',
        params: idParamsSchema,
        body: templateBodySchema.partial(),
        security: [{ bearerAuth: [] }],
        response: {
          200: metricTemplateSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'deleteMetricTemplate',
        summary: 'Remove um tipo de medição do catálogo',
        description:
          'As medições das atividades que usavam o tipo continuam funcionando, apenas ficam sem a referência ao catálogo. Requer UNIVERSITY_ADMIN.',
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

      const current = await prisma.metricTemplate.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('Measurement type')

      await prisma.metricTemplate.delete({ where: { id: current.id } })

      return reply.status(204).send(null)
    },
  )

  typed.get(
    '/activity/:activityId',
    {
      schema: {
        tags: ['metrics'],
        operationId: 'listActivityMetrics',
        summary: 'Lista as medições configuradas em uma atividade',
        description:
          'É a configuração que identifica cada valor recebido: a chave (key) informada pelo dispositivo, a unidade, o tipo do valor, a agregação e o gráfico. Sem medições a atividade não aceita registros.',
        params: activityParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(activityMetricWithCountSchema),
          ...tenantResourceErrors,
        },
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
        operationId: 'addActivityMetric',
        summary: 'Adiciona uma medição a uma atividade',
        description:
          'Informe templateId para herdar a configuração de um tipo do catálogo, ou defina os campos manualmente. A chave é gerada a partir do nome e recebe um sufixo numérico caso já exista outra igual na atividade. Publica metric.created no WebSocket. Requer UNIVERSITY_ADMIN ou EDITOR.',
        params: activityParamsSchema,
        body: activityMetricInputSchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: activityMetricSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'updateActivityMetric',
        summary: 'Atualiza a configuração de uma medição da atividade',
        description:
          'Permite ajustar rótulo, unidade, agregação, tipo de gráfico, cor, meta e ordem de exibição. Publica metric.updated no WebSocket. Requer UNIVERSITY_ADMIN ou EDITOR.',
        params: idParamsSchema,
        body: updateMetricSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: activityMetricSchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'deleteActivityMetric',
        summary: 'Remove uma medição da atividade',
        description:
          'Apaga também todos os registros já recebidos nessa medição. Publica metric.deleted no WebSocket. Requer UNIVERSITY_ADMIN ou EDITOR.',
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

      return reply.status(204).send(null)
    },
  )
}
