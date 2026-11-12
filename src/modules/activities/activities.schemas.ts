import { z } from 'zod'
import { csvListSchema, paginationSchema } from '../../schemas/common.js'

export const activityTypeSchema = z.enum(['PROJECT', 'ACTION'])
export const activityStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED'])

export const externalUrlSchema = z
  .string()
  .trim()
  .max(500)
  .url('Informe um link válido.')
  .refine((value) => /^https?:\/\//i.test(value), 'O link deve começar com http:// ou https://.')

export const createActivitySchema = z.object({
  title: z.string().min(3).max(50),
  summary: z.string().max(400).optional().nullable(),
  description: z.string().max(400).optional().nullable(),
  type: activityTypeSchema.default('PROJECT'),
  status: activityStatusSchema.default('ACTIVE'),
  externalUrl: externalUrlSchema
    .optional()
    .nullable()
    .describe('Link externo do projeto. Obrigatório em projetos e ignorado em ações.'),
  locationLabel: z.string().max(50).optional().nullable(),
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
  categoryIds: z.array(z.string().uuid()).min(1, 'Selecione pelo menos uma categoria.'),
})

export const updateActivitySchema = createActivitySchema
  .partial()
  .extend({ categoryIds: z.array(z.string().uuid()).min(1).optional() })

export const locationSchema = z
  .object({
    mapX: z.coerce.number().min(0).max(100).nullable(),
    mapY: z.coerce.number().min(0).max(100).nullable(),
    locationLabel: z.string().max(50).optional().nullable(),
  })
  .refine((value) => (value.mapX === null) === (value.mapY === null), {
    message: 'Preencha ou limpe as duas coordenadas juntas.',
    path: ['mapY'],
  })
  .transform((value) => (value.mapX === null ? { ...value, locationLabel: null } : value))

export const listActivitiesQuerySchema = paginationSchema.extend({
  search: z.string().max(180).optional(),
  type: activityTypeSchema.optional(),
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
  sort: z.enum(['recent', 'title', 'movements']).default('recent'),
})
