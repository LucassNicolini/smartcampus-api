import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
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
        summary: 'List universities visible to the session',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'University bound to the current session',
        security: [{ bearerAuth: [] }],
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
        summary: 'Create a university and optionally its first administrator',
        body: createUniversitySchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Update the university of the current session',
        body: updateUniversitySchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Define the campus map image used to pin activities',
        body: mapSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Find a university by slug',
        params: slugParamsSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Find a university by id',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Update a university by id',
        params: idParamsSchema,
        body: updateUniversitySchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Delete a university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      if (request.auth!.role !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a super administrator can delete universities')
      }

      await prisma.university.delete({ where: { id: request.params.id } })

      return reply.status(204).send()
    },
  )
}
