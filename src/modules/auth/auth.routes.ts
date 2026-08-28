import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { UnauthorizedError } from '../../lib/errors.js'
import { hashPassword, verifyPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'

const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(6),
  newPassword: z.string().min(8),
})

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.post(
    '/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        summary: 'Authenticate with email and password',
        body: loginBodySchema,
      },
    },
    async (request) => {
      const { email, password } = request.body

      const user = await prisma.user.findUnique({
        where: { email: email.toLowerCase() },
        include: {
          university: {
            select: { id: true, slug: true, name: true, primaryColor: true, logoUrl: true },
          },
        },
      })

      if (!user || !user.isActive) throw new UnauthorizedError('Invalid credentials')

      const valid = await verifyPassword(password, user.passwordHash)
      if (!valid) throw new UnauthorizedError('Invalid credentials')

      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })

      const token = app.jwt.sign({
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        universityId: user.universityId,
        universitySlug: user.university?.slug ?? null,
      })

      return {
        token,
        user: {
          id: user.id,
          slug: user.slug,
          name: user.name,
          email: user.email,
          role: user.role,
          avatarUrl: user.avatarUrl,
          jobTitle: user.jobTitle,
        },
        university: user.university,
      }
    },
  )

  typed.get(
    '/me',
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ['auth'],
        summary: 'Current session profile',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: request.auth!.userId },
        select: {
          id: true,
          slug: true,
          name: true,
          email: true,
          role: true,
          jobTitle: true,
          avatarUrl: true,
          lastLoginAt: true,
          university: {
            select: {
              id: true,
              slug: true,
              name: true,
              acronym: true,
              primaryColor: true,
              logoUrl: true,
              mapImageUrl: true,
            },
          },
        },
      })

      return { user, university: user.university }
    },
  )

  typed.post(
    '/change-password',
    {
      preHandler: [app.authenticate],
      config: { rateLimit: { max: 5, timeWindow: '5 minutes' } },
      schema: {
        tags: ['auth'],
        summary: 'Change the password of the authenticated user',
        body: changePasswordSchema,
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const current = await prisma.user.findUniqueOrThrow({
        where: { id: request.auth!.userId },
        select: { id: true, passwordHash: true },
      })

      const valid = await verifyPassword(request.body.currentPassword, current.passwordHash)
      if (!valid) throw new UnauthorizedError('Current password does not match')

      await prisma.user.update({
        where: { id: current.id },
        data: { passwordHash: await hashPassword(request.body.newPassword) },
      })

      return { success: true }
    },
  )
}
