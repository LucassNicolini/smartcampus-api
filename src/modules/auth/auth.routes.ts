import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { env } from '../../env.js'
import { UnauthorizedError } from '../../lib/errors.js'
import { hashPassword, verifyPassword } from '../../lib/password.js'
import { prisma } from '../../lib/prisma.js'
import { sessionExpiration } from '../../lib/session-expiration.js'
import { loginResponseSchema, profileResponseSchema } from '../../schemas/entities.js'
import { errorResponses } from '../../schemas/responses.js'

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
        operationId: 'login',
        summary: 'Autentica por e-mail e senha',
        description:
          'Valida as credenciais, atualiza a data do último acesso e devolve o JWT usado nas rotas protegidas, junto com o usuário e a universidade da sessão. O token expira à meia-noite do dia em que foi criado, no fuso da universidade. Limite de 10 tentativas por minuto.',
        body: loginBodySchema,
        response: {
          200: loginResponseSchema,
          ...errorResponses(401, 422, 429),
        },
      },
    },
    async (request) => {
      const { email, password } = request.body

      const user = await prisma.user.findUnique({
        where: { email: email.toLowerCase() },
        include: {
          university: {
            select: {
              id: true,
              slug: true,
              name: true,
              primaryColor: true,
              logoUrl: true,
              timezone: true,
            },
          },
        },
      })

      if (!user || !user.isActive) throw new UnauthorizedError('Invalid credentials')

      const valid = await verifyPassword(password, user.passwordHash)
      if (!valid) throw new UnauthorizedError('Invalid credentials')

      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })

      const { expiresAt } = sessionExpiration(user.university?.timezone ?? env.DEFAULT_TIMEZONE)

      const token = app.jwt.sign({
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        universityId: user.universityId,
        universitySlug: user.university?.slug ?? null,
        exp: Math.floor(expiresAt.getTime() / 1000),
      })

      return {
        token,
        expiresAt,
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
        operationId: 'getProfile',
        summary: 'Perfil da sessão atual',
        description:
          'Devolve o usuário autenticado e a universidade vinculada a ele, incluindo a imagem do mapa do campus. Use para reidratar a sessão no front.',
        security: [{ bearerAuth: [] }],
        response: {
          200: profileResponseSchema,
          ...errorResponses(401, 429),
        },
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
        operationId: 'changePassword',
        summary: 'Troca a senha do usuário autenticado',
        description:
          'Confere a senha atual antes de gravar a nova, que precisa ter ao menos 8 caracteres. Limite de 5 tentativas a cada 5 minutos.',
        body: changePasswordSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({ success: z.literal(true) }).describe('Senha alterada'),
          ...errorResponses(401, 422, 429),
        },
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

      return { success: true as const }
    },
  )
}
