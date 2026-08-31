import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { prisma } from './lib/prisma.js'
import { healthResponseSchema } from './schemas/entities.js'
import { errorResponses } from './schemas/responses.js'
import { activitiesRoutes } from './modules/activities/activities.routes.js'
import { authRoutes } from './modules/auth/auth.routes.js'
import { categoriesRoutes } from './modules/categories/categories.routes.js'
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js'
import { metricsRoutes } from './modules/metrics/metrics.routes.js'
import { publicRoutes } from './modules/public/public.routes.js'
import { ingestRoutes, recordsRoutes } from './modules/records/records.routes.js'
import { tokensRoutes } from './modules/tokens/tokens.routes.js'
import { universitiesRoutes } from './modules/universities/universities.routes.js'
import { uploadsRoutes } from './modules/uploads/uploads.routes.js'
import { usersRoutes } from './modules/users/users.routes.js'
import { connectionCount } from './ws/hub.js'

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get(
    '/health',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['health'],
        operationId: 'getHealth',
        summary: 'Verifica a API e a conexão com o banco',
        description:
          'Executa uma consulta simples no banco e devolve o tempo de vida do processo e a quantidade de conexões WebSocket ativas. Rota livre de rate limit, indicada para health check de infraestrutura.',
        response: {
          200: healthResponseSchema,
          ...errorResponses(500),
        },
      },
    },
    async () => {
      await prisma.$queryRaw`SELECT 1`

      return {
        status: 'ok' as const,
        uptime: process.uptime(),
        realtimeConnections: connectionCount(),
        at: new Date().toISOString(),
      }
    },
  )

  await app.register(authRoutes, { prefix: '/auth' })
  await app.register(publicRoutes, { prefix: '/public' })
  await app.register(universitiesRoutes, { prefix: '/universities' })
  await app.register(usersRoutes, { prefix: '/users' })
  await app.register(categoriesRoutes, { prefix: '/categories' })
  await app.register(activitiesRoutes, { prefix: '/activities' })
  await app.register(metricsRoutes, { prefix: '/metrics' })
  await app.register(recordsRoutes, { prefix: '/records' })
  await app.register(ingestRoutes, { prefix: '/ingest' })
  await app.register(dashboardRoutes, { prefix: '/dashboard' })
  await app.register(uploadsRoutes, { prefix: '/uploads' })
  await app.register(tokensRoutes, { prefix: '/ingest-tokens' })
}
