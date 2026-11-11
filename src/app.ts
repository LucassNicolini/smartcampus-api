import fastifyCors from '@fastify/cors'
import fastifyRateLimit from '@fastify/rate-limit'
import fastifySensible from '@fastify/sensible'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import {
  createJsonSchemaTransformObject,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { z } from 'zod'
import { swaggerOptions, swaggerUiOptions } from './docs/openapi.js'
import { componentSchemas } from './docs/schemas.js'
import { corsOrigins, env } from './env.js'
import { authPlugin } from './plugins/auth.js'
import { errorHandler } from './plugins/error-handler.js'
import { AppError } from './lib/errors.js'
import fastifyMultipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import { mkdir } from 'node:fs/promises'
import { localUploadRoot } from './lib/storage.js'
import { registerRoutes } from './routes.js'
import { validationMessages } from './schemas/validation-messages.js'
import { websocketRoutes } from './ws/routes.js'

export async function buildApp(): Promise<FastifyInstance> {
  z.setErrorMap(validationMessages)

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
      const authorization = request.headers.authorization
      if (typeof authorization === 'string' && authorization.length > 0) {
        return `auth:${authorization.slice(-32)}`
      }
      return `ip:${request.ip}`
    },
    errorResponseBuilder: (_request, context) =>
      new AppError(
        'Muitas solicitações. Aguarde um momento e tente novamente.',
        context.statusCode,
        'RATE_LIMIT_EXCEEDED',
      ),
  })

  await app.register(fastifyMultipart, {
    limits: { fileSize: env.R2_UPLOAD_MAX_SIZE, files: 1 },
  })

  const uploadRoot = localUploadRoot()
  await mkdir(uploadRoot, { recursive: true })

  await app.register(fastifyStatic, {
    root: uploadRoot,
    prefix: '/uploads/',
    decorateReply: false,
  })

  await app.register(authPlugin)
  await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 64 } })

  await app.register(fastifySwagger, {
    ...swaggerOptions,
    transform: jsonSchemaTransform,
    transformObject: createJsonSchemaTransformObject({ schemas: componentSchemas }),
  })

  await app.register(fastifySwaggerUi, swaggerUiOptions)

  await app.register(websocketRoutes)
  await app.register(registerRoutes, { prefix: '/api/v1' })

  return app
}
