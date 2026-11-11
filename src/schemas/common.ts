import { z } from 'zod'

export const uuidSchema = z.string().uuid()

export const idParamsSchema = z.object({ id: uuidSchema })

export const slugParamsSchema = z.object({ slug: z.string().min(1) })

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(10),
})

export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc')

export const hexColorSchema = z
  .string()
  .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Informe uma cor hexadecimal, como #0f766e.')

export const slugSchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use palavras em letras minúsculas separadas por hífens.')

export const csvListSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => {
    if (!value) return [] as string[]
    const raw = Array.isArray(value) ? value : value.split(',')
    return raw.map((item) => item.trim()).filter(Boolean)
  })

const uuidPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

export function categoryReferenceFilter(references: string[]) {
  const ids = references.filter((value) => uuidPattern.test(value))
  const slugs = references.filter((value) => !uuidPattern.test(value))

  const filters: ({ id: { in: string[] } } | { slug: { in: string[] } })[] = []

  if (ids.length > 0) filters.push({ id: { in: ids } })
  if (slugs.length > 0) filters.push({ slug: { in: slugs } })

  return filters
}

export type Pagination = z.infer<typeof paginationSchema>

export function buildMeta(total: number, pagination: Pagination) {
  return {
    page: pagination.page,
    perPage: pagination.perPage,
    total,
    totalPages: Math.max(1, Math.ceil(total / pagination.perPage)),
  }
}

export function skipTake(pagination: Pagination) {
  return {
    skip: (pagination.page - 1) * pagination.perPage,
    take: pagination.perPage,
  }
}
