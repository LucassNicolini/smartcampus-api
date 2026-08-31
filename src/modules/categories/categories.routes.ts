import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { hexColorSchema, idParamsSchema } from '../../schemas/common.js'
import { categorySchema } from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  noContentSchema,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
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
        operationId: 'listCategories',
        summary: 'Lista os 17 ODS padrão e as categorias próprias da universidade',
        description:
          'Use scope=system para apenas os ODS, scope=custom para apenas as categorias da universidade e scope=all (padrão) para as duas listas. A ordenação já vem pronta para exibição: ODS primeiro, na ordem oficial, seguidos das categorias próprias.',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: collection(categorySchema),
          ...tenantErrors,
        },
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
        operationId: 'getCategory',
        summary: 'Busca uma categoria disponível para a universidade atual',
        description:
          'Aceita tanto uma categoria própria da universidade quanto uma das 17 categorias padrão do sistema.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: categorySchema,
          ...tenantResourceErrors,
        },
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
        operationId: 'createCategory',
        summary: 'Cria uma categoria própria da universidade',
        description:
          'A imagem vetorial (iconUrl) é obrigatória: informe uma URL do bucket R2 ou um caminho servido pelo front. Publica category.changed no WebSocket. Requer UNIVERSITY_ADMIN ou EDITOR.',
        body: createCategorySchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: categorySchema,
          ...errorResponses(401, 403, 409, 422, 429),
        },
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
        operationId: 'updateCategory',
        summary: 'Atualiza uma categoria própria da universidade',
        description:
          'As 17 categorias padrão dos ODS não podem ser alteradas: tentar editá-las devolve 403.',
        params: idParamsSchema,
        body: updateCategorySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: categorySchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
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
        operationId: 'deleteCategory',
        summary: 'Remove uma categoria própria da universidade',
        description:
          'As categorias padrão dos ODS não podem ser removidas. Ao apagar uma categoria própria, ela é desvinculada das atividades sem apagá-las. Requer UNIVERSITY_ADMIN.',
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

      return reply.status(204).send(null)
    },
  )
}
