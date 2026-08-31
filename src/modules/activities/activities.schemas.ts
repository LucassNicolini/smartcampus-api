import { z } from 'zod'
import { csvListSchema, hexColorSchema, paginationSchema } from '../../schemas/common.js'

export const activityKindSchema = z.enum(['PROJECT', 'ACTION'])
export const activityStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED'])
export const metricValueTypeSchema = z.enum(['NUMBER', 'INTEGER', 'BOOLEAN', 'TEXT'])
export const metricAggregationSchema = z.enum(['SUM', 'AVG', 'MIN', 'MAX', 'LAST', 'COUNT'])
export const metricChartTypeSchema = z.enum(['LINE', 'BAR', 'AREA'])

export const activityMetricInputSchema = z.object({
  templateId: z.string().uuid().optional().nullable(),
  key: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase words separated by hyphens')
    .optional(),
  label: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  unit: z.string().max(30).optional().nullable(),
  valueType: metricValueTypeSchema.default('NUMBER'),
  aggregation: metricAggregationSchema.default('SUM'),
  chartType: metricChartTypeSchema.default('LINE'),
  colorHex: hexColorSchema.default('#0f766e'),
  targetValue: z.coerce.number().optional().nullable(),
  isRequired: z.boolean().default(false),
  position: z.coerce.number().int().min(0).default(0),
})

export const createActivitySchema = z.object({
  title: z.string().min(3).max(180),
  summary: z.string().max(280).optional().nullable(),
  description: z.string().max(5000).optional().nullable(),
  kind: activityKindSchema.default('PROJECT'),
  status: activityStatusSchema.default('ACTIVE'),
  coverImageUrl: z.string().max(500).optional().nullable(),
  locationLabel: z.string().max(180).optional().nullable(),
  mapX: z.coerce.number().min(0).max(100).optional().nullable(),
  mapY: z.coerce.number().min(0).max(100).optional().nullable(),
  startDate: z.coerce.date().optional().nullable(),
  endDate: z.coerce.date().optional().nullable(),
  isPublic: z.boolean().default(true),
  responsibleIds: z
    .array(z.string().uuid())
    .max(20)
    .default([])
    .describe(
      'Usuários responsáveis pela atividade. Enviar a lista substitui os responsáveis atuais.',
    ),
  categoryIds: z.array(z.string().uuid()).min(1, 'Select at least one category'),
  metrics: z.array(activityMetricInputSchema).default([]),
})

export const updateActivitySchema = createActivitySchema
  .partial()
  .omit({ metrics: true })
  .extend({ categoryIds: z.array(z.string().uuid()).min(1).optional() })

export const locationSchema = z.object({
  mapX: z.coerce.number().min(0).max(100),
  mapY: z.coerce.number().min(0).max(100),
  locationLabel: z.string().max(180).optional().nullable(),
})

export const listActivitiesQuerySchema = paginationSchema.extend({
  search: z.string().max(180).optional(),
  kind: activityKindSchema.optional(),
  status: activityStatusSchema.optional(),
  categories: csvListSchema,
  onlyWithLocation: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  isPublic: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  startFrom: z.coerce
    .date()
    .optional()
    .describe('Traz apenas atividades que começam nesta data ou depois'),
  endTo: z.coerce
    .date()
    .optional()
    .describe('Traz apenas atividades que terminam nesta data ou antes'),
  sort: z.enum(['recent', 'title', 'records']).default('recent'),
})

export const dashboardQuerySchema = z.object({
  granularity: z.enum(['hour', 'day', 'week', 'month']).default('day'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})
