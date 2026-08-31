import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { universitySchema, universityWithCountsSchema } from '../../schemas/entities.js'
import {
  errorResponses,
  noContentSchema,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'
import {
  buildMeta,
  hexColorSchema,
  idParamsSchema,
  paginationSchema,
  skipTake,
  slugParamsSchema,
} from '../../schemas/common.js'
import { publish } from '../../ws/hub.js'
import { defaultMetricTemplates } from '../metrics/default-templates.js'

const universityBaseSchema = z.object({
  name: z.string().min(3).max(160),
  acronym: z.string().max(20).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  state: z.string().max(120).optional().nullable(),
  country: z.string().max(120).optional(),
  timezone: z.string().max(60).optional(),
  websiteUrl: z.string().url().optional().nullable(),
  contactEmail: z.string().email().optional().nullable(),
  logoUrl: z.string().max(500).optional().nullable(),
  primaryColor: hexColorSchema.optional(),
  mapImageUrl: z.string().max(500).optional().nullable(),
  mapImageWidth: z.coerce.number().int().positive().optional().nullable(),
  mapImageHeight: z.coerce.number().int().positive().optional().nullable(),
  mapDescription: z.string().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
})

const createUniversitySchema = universityBaseSchema.extend({
  slug: z.string().min(2).max(80).optional(),
  admin: z
    .object({
      name: z.string().min(3).max(160),
      email: z.string().email(),
      password: z.string().min(8),
      jobTitle: z.string().max(120).optional(),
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
  mapImageWidth: z.coerce.number().int().positive().optional(),
  mapImageHeight: z.coerce.number().int().positive().optional(),
  mapDescription: z.string().max(500).optional(),
})

async function seedMetricTemplates(universityId: string): Promise<void> {
  await prisma.metricTemplate.createMany({
    data: defaultMetricTemplates.map((template) => ({ ...template, universityId })),
    skipDuplicates: true,
  })
}

export async function universitiesRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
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
          include: { _count: { select: { activities: true, users: true, categories: true } } },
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
        include: { _count: { select: { activities: true, users: true, categories: true } } },
      })

      if (!university) throw new NotFoundError('University')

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
          'Exclusivo do SUPER_ADMIN. Gera o slug a partir do nome (ou usa o slug informado), cria os 12 tipos de medição padrão para a nova universidade e, se o objeto admin for enviado, também o usuário UNIVERSITY_ADMIN inicial. As 17 categorias dos ODS são compartilhadas pelo sistema e já ficam disponíveis.',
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

      const university = await prisma.university.create({
        data: { ...data, slug: uniqueSlug },
      })

      await seedMetricTemplates(university.id)

      if (admin) {
        const adminSlug = await buildUniqueSlug(admin.name, async (candidate) => {
          const found = await prisma.user.findFirst({
            where: { universityId: university.id, slug: candidate },
          })
          return Boolean(found)
        })

        await prisma.user.create({
          data: {
            universityId: university.id,
            slug: adminSlug,
            name: admin.name,
            email: admin.email.toLowerCase(),
            jobTitle: admin.jobTitle,
            passwordHash: await hashPassword(admin.password),
            role: 'UNIVERSITY_ADMIN',
          },
        })
      }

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
          'Atualiza dados institucionais e identidade visual. Publica o evento university.updated no WebSocket. Requer UNIVERSITY_ADMIN.',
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
          'Grava a imagem usada para marcar e exibir os pins das atividades. Informe a largura e a altura originais para que a proporção do mapa seja respeitada no front (as coordenadas dos pins são percentuais e continuam válidas). Requer UNIVERSITY_ADMIN.',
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
      const university = await prisma.university.findUnique({ where: { id: request.params.id } })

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

  typed.delete(
    '/:id',
    {
      schema: {
        tags: ['universities'],
        operationId: 'deleteUniversity',
        summary: 'Remove uma universidade',
        description:
          'Exclusivo do SUPER_ADMIN. Apaga em cascata usuários, categorias próprias, atividades, medições, registros e tokens da universidade.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          204: noContentSchema,
          ...errorResponses(401, 403, 404, 429),
        },
      },
    },
    async (request, reply) => {
      if (request.auth!.role !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a super administrator can delete universities')
      }

      await prisma.university.delete({ where: { id: request.params.id } })

      return reply.status(204).send(null)
    },
  )
}
