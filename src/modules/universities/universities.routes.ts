import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { activityAccessWhere, isAdministrator } from '../../lib/permissions.js'
import { buildUniqueSlug, slugify } from '../../lib/slug.js'
import { universitySchema, universityWithCountsSchema } from '../../schemas/entities.js'
import {
  errorResponses,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import {
  buildMeta,
  idParamsSchema,
  paginationSchema,
  skipTake,
  slugParamsSchema,
} from '../../schemas/common.js'
import { publish } from '../../ws/hub.js'

const universityBaseSchema = z.object({
  name: z.string().min(3).max(80),
  acronym: z.string().max(20).optional().nullable(),
  city: z.string().max(50).optional().nullable(),
  state: z.string().max(50).optional().nullable(),
  timezone: z.string().max(60).optional(),
  contactEmail: z.string().email().optional().nullable(),
  mapImageUrl: z.string().max(500).optional().nullable(),
  mapDescription: z.string().max(400).optional().nullable(),
  isActive: z.boolean().optional(),
})

const createUniversitySchema = universityBaseSchema.extend({
  slug: z.string().min(2).max(80).optional(),
  admin: z
    .object({
      name: z.string().min(3).max(80),
      email: z.string().email(),
      password: z.string().min(8),
    })
    .optional(),
})

const updateUniversitySchema = universityBaseSchema.partial()

const listQuerySchema = paginationSchema.extend({
  search: z.string().max(160).optional(),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
})

const mapSchema = z.object({
  mapImageUrl: z.string().max(500),
  mapDescription: z.string().max(400).optional(),
})

const universityWithCountsInclude = {
  _count: { select: { activities: true, users: true, categories: true } },
} satisfies Prisma.UniversityInclude

export async function universitiesRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'listUniversities',
        summary: 'Lista as universidades visíveis para a sessão',
        description:
          'Um SUPER_ADMIN vê todas as universidades; os demais perfis veem apenas a própria. Aceita busca por nome, slug ou sigla e filtro por situação.',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(universityWithCountsSchema),
          ...tenantErrors,
        },
      },
    },
    async (request) => {
      const { page, perPage, search, isActive } = request.query
      const pagination = { page, perPage }

      const where = {
        ...(request.auth!.role === 'SUPER_ADMIN'
          ? {}
          : { id: request.auth!.universityId ?? '00000000-0000-0000-0000-000000000000' }),
        ...(isActive === undefined ? {} : { isActive }),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { slug: { contains: search, mode: 'insensitive' as const } },
                { acronym: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      }

      const [data, total] = await Promise.all([
        prisma.university.findMany({
          where,
          orderBy: { name: 'asc' },
          ...skipTake(pagination),
          include: universityWithCountsInclude,
        }),
        prisma.university.count({ where }),
      ])

      return { data, meta: buildMeta(total, pagination) }
    },
  )

  typed.get(
    '/current',
    {
      schema: {
        tags: ['universities'],
        operationId: 'getCurrentUniversity',
        summary: 'Universidade da sessão atual',
        description:
          'Devolve a universidade resolvida pelo token, com a contagem de atividades, usuários e categorias próprias. É a rota usada pelas telas de configuração e pelo mapa administrativo.',
        security: [{ bearerAuth: [] }],
        response: {
          200: universityWithCountsSchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const university = await prisma.university.findUnique({
        where: { id: universityId },
        include: universityWithCountsInclude,
      })

      if (!university) throw new NotFoundError('University')

      if (!isAdministrator(request.auth!.role)) {
        const activityWhere = activityAccessWhere(request.auth!, universityId)
        const [activities, users, categories] = await Promise.all([
          prisma.activity.count({ where: activityWhere }),
          prisma.user.count({
            where: { universityId, responsibleFor: { some: { activity: activityWhere } } },
          }),
          prisma.category.count({
            where: { universityId, activities: { some: { activity: activityWhere } } },
          }),
        ])
        return { ...university, _count: { activities, users, categories } }
      }

      return university
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize(),
      schema: {
        tags: ['universities'],
        operationId: 'createUniversity',
        summary: 'Cria uma universidade e, opcionalmente, o primeiro administrador',
        description:
          'Exclusivo do SUPER_ADMIN. Gera o slug a partir do nome (ou usa o slug informado), cria a universidade e, se o objeto admin for enviado, também o usuário UNIVERSITY_ADMIN inicial. As 17 categorias dos ODS são compartilhadas pelo sistema e já ficam disponíveis.',
        body: createUniversitySchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: universitySchema,
          ...errorResponses(401, 403, 409, 422, 429),
        },
      },
    },
    async (request, reply) => {
      if (request.auth!.role !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a super administrator can create universities')
      }

      const { admin, slug, ...data } = request.body

      const uniqueSlug = await buildUniqueSlug(slug ?? data.name, async (candidate) => {
        const found = await prisma.university.findUnique({ where: { slug: candidate } })
        return Boolean(found)
      })

      const adminEmail = admin?.email.toLowerCase()
      const adminPasswordHash = admin ? await hashPassword(admin.password) : null

      if (adminEmail) {
        const taken = await prisma.user.findUnique({ where: { email: adminEmail } })
        if (taken) throw new ConflictError('This email is already in use')
      }

      const university = await prisma.$transaction(async (tx) => {
        const record = await tx.university.create({ data: { ...data, slug: uniqueSlug } })

        if (admin && adminEmail && adminPasswordHash) {
          await tx.user.create({
            data: {
              universityId: record.id,
              slug: slugify(admin.name),
              name: admin.name,
              email: adminEmail,
              passwordHash: adminPasswordHash,
              role: 'UNIVERSITY_ADMIN',
            },
          })
        }

        return record
      })

      return reply.status(201).send(university)
    },
  )

  typed.patch(
    '/current',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'updateCurrentUniversity',
        summary: 'Atualiza a universidade da sessão',
        description:
          'Atualiza os dados institucionais e a imagem do mapa do campus. Publica o evento university.updated no WebSocket. Requer UNIVERSITY_ADMIN.',
        body: updateUniversitySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: universitySchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const university = await prisma.university.update({
        where: { id: universityId },
        data: request.body,
      })

      publish({ event: 'university.updated', universityId, payload: { id: universityId } })

      return university
    },
  )

  typed.put(
    '/current/map',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'setCurrentUniversityMap',
        summary: 'Define a imagem do mapa do campus',
        description:
          'Grava a imagem usada para marcar e exibir os pins das atividades. A proporção do mapa é lida da própria imagem no front e as coordenadas dos pins são percentuais, então trocar a imagem mantém as marcações válidas. Requer UNIVERSITY_ADMIN.',
        body: mapSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: universitySchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const university = await prisma.university.update({
        where: { id: universityId },
        data: request.body,
      })

      publish({ event: 'university.updated', universityId, payload: { id: universityId } })

      return university
    },
  )

  typed.get(
    '/slug/:slug',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'getUniversityBySlug',
        summary: 'Busca uma universidade pelo slug',
        description:
          'Só devolve a universidade da própria sessão; um SUPER_ADMIN pode consultar qualquer uma.',
        params: slugParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: universitySchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const university = await prisma.university.findUnique({
        where: { slug: request.params.slug },
      })

      if (!university) throw new NotFoundError('University')
      request.assertUniversity(university.id)

      return university
    },
  )

  typed.get(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'getUniversity',
        summary: 'Busca uma universidade pelo id',
        description:
          'Só devolve a universidade da própria sessão; um SUPER_ADMIN pode consultar qualquer uma.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: universitySchema,
          ...tenantResourceErrors,
        },
      },
    },
    async (request) => {
      const university = await prisma.university.findUnique({
        where: { id: request.params.id },
      })

      if (!university) throw new NotFoundError('University')
      request.assertUniversity(university.id)

      return university
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['universities'],
        operationId: 'updateUniversity',
        summary: 'Atualiza uma universidade pelo id',
        description:
          'Mesma operação de PATCH /universities/current, útil para o SUPER_ADMIN atuar em outra universidade. Requer UNIVERSITY_ADMIN.',
        params: idParamsSchema,
        body: updateUniversitySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: universitySchema,
          ...errorResponses(401, 403, 404, 422, 429),
        },
      },
    },
    async (request) => {
      request.assertUniversity(request.params.id)

      const university = await prisma.university.update({
        where: { id: request.params.id },
        data: request.body,
      })

      publish({
        event: 'university.updated',
        universityId: university.id,
        payload: { id: university.id },
      })

      return university
    },
  )
}
