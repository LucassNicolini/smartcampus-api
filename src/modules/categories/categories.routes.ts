import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { activityAccessWhere } from '../../lib/permissions.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { hexColorSchema, idParamsSchema } from '../../schemas/common.js'
import { categorySchema } from '../../schemas/entities.js'
import {
  collection,
  errorResponses,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import { publish } from '../../ws/hub.js'

const createCategorySchema = z.object({
  name: z.string().min(2).max(50),
  description: z.string().max(400).optional().nullable(),
  colorHex: hexColorSchema.default('#0f766e'),
  iconUrl: z.string().min(1).max(500),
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

async function assertCategoryNameAvailable(
  universityId: string,
  name: string,
  ignoreId?: string,
): Promise<void> {
  const duplicated = await prisma.category.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      OR: [{ universityId }, { universityId: null, isSystem: true }],
      ...(ignoreId ? { id: { not: ignoreId } } : {}),
    },
    select: { id: true },
  })

  if (duplicated) throw new ConflictError('Já existe uma categoria com esse nome.')
}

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
        select: {
          ...categorySelect,
          _count: {
            select: {
              activities: { where: { activity: activityAccessWhere(request.auth!, universityId) } },
            },
          },
        },
        orderBy: [{ isSystem: 'desc' }, { sdgNumber: 'asc' }, { name: 'asc' }],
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
        select: {
          ...categorySelect,
          _count: {
            select: {
              activities: { where: { activity: activityAccessWhere(request.auth!, universityId) } },
            },
          },
        },
      })

      if (!category) throw new NotFoundError('Categoria não encontrada.')

      return category
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['categories'],
        operationId: 'createCategory',
        summary: 'Cria uma categoria própria da universidade',
        description:
          'A imagem (iconUrl) é obrigatória: use o campo de upload da tela, que envia o arquivo e devolve a URL. O nome não pode repetir outra categoria já disponível para a universidade, incluindo os ODS padrão. Publica category.changed no WebSocket. Requer UNIVERSITY_ADMIN.',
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

      await assertCategoryNameAvailable(universityId, request.body.name)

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
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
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

      if (!current) throw new NotFoundError('Categoria não encontrada.')
      if (current.isSystem || current.universityId !== universityId) {
        throw new ForbiddenError('As categorias padrão dos ODS não podem ser alteradas.')
      }

      if (request.body.name) {
        await assertCategoryNameAvailable(universityId, request.body.name, current.id)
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
}
