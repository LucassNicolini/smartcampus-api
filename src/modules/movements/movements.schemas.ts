import { z } from 'zod'
import { paginationSchema } from '../../schemas/common.js'

export const createMovementSchema = z.object({
  name: z.string().trim().min(3).max(80),
  description: z.string().trim().min(3).max(400),
  quantity: z.coerce.number().positive('The quantity must be greater than zero'),
  movedAt: z.coerce.date().describe('Data em que a ação foi realizada'),
})

export const listMovementsQuerySchema = paginationSchema

export const listAllMovementsQuerySchema = paginationSchema.extend({
  search: z
    .string()
    .max(180)
    .optional()
    .describe('Busca no nome e na descrição da movimentação e no título da ação'),
  activityId: z.string().uuid().optional(),
  createdById: z.string().uuid().optional().describe('Usuário que lançou a movimentação'),
  from: z.coerce.date().optional().describe('Movimentações feitas a partir desta data'),
  to: z.coerce.date().optional().describe('Movimentações feitas até esta data'),
})

export const movementSelect = {
  id: true,
  activityId: true,
  name: true,
  description: true,
  quantity: true,
  movedAt: true,
  createdById: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
} as const
