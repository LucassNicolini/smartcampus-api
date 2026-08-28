import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { hexColorSchema, idParamsSchema } from '../../schemas/common.js'
import { publish } from '../../ws/hub.js'

const createCategorySchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  colorHex: hexColorSchema.default('#0f766e'),
  iconUrl: z.string().min(1).max(500),
  position: z.coerce.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
})

const updateCategorySchema = createCategorySchema.partial()

const listQuerySchema = z.object({
  search: z.string().max(160).optional(),
  scope: z.enum(['all', 'system', 'custom']).default('all'),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
})

const categorySelect = {
  id: true,
  universityId: true,
  slug: true,
  name: true,
  description: true,
  colorHex: true,
  iconUrl: true,
  sdgNumber: true,
  isSystem: true,
  isActive: true,
  position: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { activities: true } },
} satisfies Prisma.CategorySelect

export async function categoriesRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      schema: {
        tags: ['categories'],
        summary: 'List the default SDG categories plus the university custom ones',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { search, scope, isActive } = request.query

      const scopeFilter: Prisma.CategoryWhereInput =
        scope === 'system'
          ? { isSystem: true, universityId: null }
          : scope === 'custom'
            ? { universityId }
            : { OR: [{ universityId }, { universityId: null, isSystem: true }] }

      const data = await prisma.category.findMany({
        where: {
          ...scopeFilter,
          ...(isActive === undefined ? {} : { isActive }),
          ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
        },
        select: categorySelect,
        orderBy: [{ isSystem: 'desc' }, { sdgNumber: 'asc' }, { position: 'asc' }, { name: 'asc' }],
      })

      return { data }
    },
  )

  typed.get(
    '/:id',
    {
      schema: {
        tags: ['categories'],
        summary: 'Find a category available to the current university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const category = await prisma.category.findFirst({
        where: {
          id: request.params.id,
          OR: [{ universityId }, { universityId: null, isSystem: true }],
        },
        select: categorySelect,
      })

      if (!category) throw new NotFoundError('Category')

      return category
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['categories'],
        summary: 'Create a custom category for the current university',
        body: createCategorySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const slug = await buildUniqueSlug(request.body.name, async (candidate) => {
        const found = await prisma.category.findFirst({ where: { universityId, slug: candidate } })
        return Boolean(found)
      })

      const category = await prisma.category.create({
        data: { ...request.body, slug, universityId, isSystem: false },
        select: categorySelect,
      })

      publish({ event: 'category.changed', universityId, payload: { id: category.id } })

      return reply.status(201).send(category)
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      schema: {
        tags: ['categories'],
        summary: 'Update a custom category of the current university',
        params: idParamsSchema,
        body: updateCategorySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.category.findUnique({
        where: { id: request.params.id },
        select: { id: true, universityId: true, isSystem: true },
      })

      if (!current) throw new NotFoundError('Category')
      if (current.isSystem || current.universityId !== universityId) {
        throw new ForbiddenError('Default SDG categories cannot be changed')
      }

      const category = await prisma.category.update({
        where: { id: current.id },
        data: request.body,
        select: categorySelect,
      })

      publish({ event: 'category.changed', universityId, payload: { id: category.id } })

      return category
    },
  )

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['categories'],
        summary: 'Delete a custom category of the current university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      const current = await prisma.category.findUnique({
        where: { id: request.params.id },
        select: { id: true, universityId: true, isSystem: true },
      })

      if (!current) throw new NotFoundError('Category')
      if (current.isSystem || current.universityId !== universityId) {
        throw new ForbiddenError('Default SDG categories cannot be deleted')
      }

      await prisma.category.delete({ where: { id: current.id } })

      publish({ event: 'category.changed', universityId, payload: { id: current.id } })

      return reply.status(204).send()
    },
  )
}
