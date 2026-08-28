import fastifyCors from '@fastify/cors'
import fastifyRateLimit from '@fastify/rate-limit'
import fastifySensible from '@fastify/sensible'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { corsOrigins, env } from './env.js'
import { authPlugin } from './plugins/auth.js'
import { errorHandler } from './plugins/error-handler.js'
import { registerRoutes } from './routes.js'
import { websocketRoutes } from './ws/routes.js'

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty',
              options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
            }
          : undefined,
    },
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  await app.register(fastifySensible)
  await app.register(errorHandler)

  await app.register(fastifyCors, {
    origin: corsOrigins.includes('*') ? true : corsOrigins,
    credentials: true,
    exposedHeaders: ['x-total-count'],
  })

  await app.register(fastifyRateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    keyGenerator: (request) => {
      const apiKey = request.headers['x-api-key']
      if (typeof apiKey === 'string' && apiKey.length > 0) return `key:${apiKey}`
      const authorization = request.headers.authorization
      if (typeof authorization === 'string' && authorization.length > 0) {
        return `auth:${authorization.slice(-32)}`
      }
      return `ip:${request.ip}`
    },
    errorResponseBuilder: (_request, context) => ({
      code: 'RATE_LIMIT_EXCEEDED',
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  })

  await app.register(authPlugin)
  await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 64 } })

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'Smart Campus API',
        description: 'Multi-tenant API for sustainability projects and actions on campus',
        version: '0.1.0',
      },
      servers: [{ url: `http://localhost:${env.PORT}` }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          ingestKey: { type: 'apiKey', name: 'x-api-key', in: 'header' },
        },
      },
    },
    transform: jsonSchemaTransform,
  })

  await app.register(fastifySwaggerUi, { routePrefix: '/docs' })

  await app.register(websocketRoutes)
  await app.register(registerRoutes, { prefix: '/api/v1' })

  return app
}
