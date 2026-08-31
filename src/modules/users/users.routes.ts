import type { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js'
import { hashPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { buildUniqueSlug } from '../../lib/slug.js'
import { buildMeta, idParamsSchema, paginationSchema, skipTake } from '../../schemas/common.js'
import { userSchema } from '../../schemas/entities.js'
import {
  errorResponses,
  noContentSchema,
  paginated,
  tenantErrors,
  tenantResourceErrors,
} from '../../schemas/responses.js'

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
        operationId: 'listUsers',
        summary: 'Lista os usuários da universidade atual',
        description:
          'Aceita busca por nome, e-mail ou cargo, além de filtros por perfil e situação. Nunca devolve o hash da senha.',
        querystring: listQuerySchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: paginated(userSchema),
          ...tenantErrors,
        },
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
        operationId: 'getUser',
        summary: 'Busca um usuário da universidade atual',
        description: 'Usuários de outra universidade devolvem 404, mesmo que o id exista no banco.',
        params: idParamsSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: userSchema,
          ...tenantResourceErrors,
        },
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
        operationId: 'createUser',
        summary: 'Cria um usuário na universidade atual',
        description:
          'A senha é gravada com hash bcrypt e o e-mail precisa ser único na plataforma. Somente um SUPER_ADMIN pode conceder o perfil SUPER_ADMIN. Requer UNIVERSITY_ADMIN.',
        body: createUserSchema,
        security: [{ bearerAuth: [] }],
        response: {
          201: userSchema,
          ...errorResponses(401, 403, 409, 422, 429),
        },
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
        operationId: 'updateUser',
        summary: 'Atualiza um usuário da universidade atual',
        description:
          'Todos os campos são opcionais. Enviar password troca a senha; omitir mantém a atual. Requer UNIVERSITY_ADMIN.',
        params: idParamsSchema,
        body: updateUserSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: userSchema,
          ...errorResponses(401, 403, 404, 409, 422, 429),
        },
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
        operationId: 'deleteUser',
        summary: 'Remove um usuário da universidade atual',
        description:
          'Não é permitido remover o próprio usuário. As atividades sob responsabilidade dele ficam sem responsável, sem serem apagadas. Requer UNIVERSITY_ADMIN.',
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

      if (request.params.id === request.auth!.userId) {
        throw new ForbiddenError('You cannot delete your own user')
      }

      const current = await prisma.user.findFirst({
        where: { id: request.params.id, universityId },
        select: { id: true },
      })

      if (!current) throw new NotFoundError('User')

      await prisma.user.delete({ where: { id: current.id } })

      return reply.status(204).send(null)
    },
  )
}
