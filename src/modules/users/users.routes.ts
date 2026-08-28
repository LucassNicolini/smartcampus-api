import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { buildMeta, idParamsSchema, paginationSchema, skipTake } from '../../schemas/common.js'

const roleSchema = z.enum(['SUPER_ADMIN', 'UNIVERSITY_ADMIN', 'EDITOR', 'VIEWER'])

const createUserSchema = z.object({
  name: z.string().min(3).max(160),
  email: z.string().email(),
  password: z.string().min(8).max(72),
  role: roleSchema.default('VIEWER'),
  jobTitle: z.string().max(120).optional().nullable(),
  avatarUrl: z.string().max(500).optional().nullable(),
  isActive: z.boolean().default(true),
})

const updateUserSchema = createUserSchema
  .partial()
  .omit({ password: true })
  .extend({ password: z.string().min(8).max(72).optional() })

const listQuerySchema = paginationSchema.extend({
  search: z.string().max(160).optional(),
  role: roleSchema.optional(),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
})

const userSelect = {
  id: true,
  slug: true,
  name: true,
  email: true,
  role: true,
  jobTitle: true,
  avatarUrl: true,
  isActive: true,
  lastLoginAt: true,
  universityId: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { responsibleFor: true } },
} satisfies Prisma.UserSelect

export async function usersRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/',
    {
      schema: {
        tags: ['users'],
        summary: 'List users of the current university',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()
      const { page, perPage, search, role, isActive } = request.query
      const pagination = { page, perPage }

      const where: Prisma.UserWhereInput = {
        universityId,
        ...(role ? { role } : {}),
        ...(isActive === undefined ? {} : { isActive }),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
                { jobTitle: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      }

      const [data, total] = await Promise.all([
        prisma.user.findMany({
          where,
          select: userSelect,
          orderBy: { name: 'asc' },
          ...skipTake(pagination),
        }),
        prisma.user.count({ where }),
      ])

      return { data, meta: buildMeta(total, pagination) }
    },
  )

  typed.get(
    '/:id',
    {
      schema: {
        tags: ['users'],
        summary: 'Find a user of the current university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const user = await prisma.user.findFirst({
        where: { id: request.params.id, universityId },
        select: userSelect,
      })

      if (!user) throw new NotFoundError('User')

      return user
    },
  )

  typed.post(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['users'],
        summary: 'Create a user inside the current university',
        body: createUserSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()
      const { password, email, role, ...rest } = request.body

      if (role === 'SUPER_ADMIN' && request.auth!.role !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a super administrator can grant this role')
      }

      const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
      if (existing) throw new ConflictError('This email is already in use')

      const slug = await buildUniqueSlug(rest.name, async (candidate) => {
        const found = await prisma.user.findFirst({ where: { universityId, slug: candidate } })
        return Boolean(found)
      })

      const user = await prisma.user.create({
        data: {
          ...rest,
          role,
          slug,
          email: email.toLowerCase(),
          universityId,
          passwordHash: await hashPassword(password),
        },
        select: userSelect,
      })

      return reply.status(201).send(user)
    },
  )

  typed.patch(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['users'],
        summary: 'Update a user of the current university',
        params: idParamsSchema,
        body: updateUserSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const universityId = request.tenantId()

      const current = await prisma.user.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('User')

      const { password, email, role, ...rest } = request.body

      if (role === 'SUPER_ADMIN' && request.auth!.role !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a super administrator can grant this role')
      }

      if (email) {
        const duplicated = await prisma.user.findFirst({
          where: { email: email.toLowerCase(), id: { not: current.id } },
        })
        if (duplicated) throw new ConflictError('This email is already in use')
      }

      return prisma.user.update({
        where: { id: current.id },
        data: {
          ...rest,
          ...(role ? { role } : {}),
          ...(email ? { email: email.toLowerCase() } : {}),
          ...(password ? { passwordHash: await hashPassword(password) } : {}),
        },
        select: userSelect,
      })
    },
  )

  typed.delete(
    '/:id',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['users'],
        summary: 'Delete a user of the current university',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const universityId = request.tenantId()

      if (request.params.id === request.auth!.userId) {
        throw new ForbiddenError('You cannot delete your own user')
      }

      const current = await prisma.user.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('User')

      await prisma.user.delete({ where: { id: current.id } })

      return reply.status(204).send()
    },
  )
}
