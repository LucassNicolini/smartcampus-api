import { Prisma } from '@prisma/client'
import type { FastifyError, FastifyInstance } from 'fastify'
import fp from 'fastify-plugin'
import { ZodError } from 'zod'
import { env } from '../env.js'
import { AppError } from '../lib/errors.js'

type NormalizedError = FastifyError & { validation?: unknown }

export const errorHandler = fp(async (app: FastifyInstance) => {
  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${request.method} ${request.url} not found`,
    })
  })

  app.setErrorHandler((error, request, reply) => {
    const normalized = error as NormalizedError

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        code: error.code,
        message: error.message,
        details: error.details,
      })
    }

    if (error instanceof ZodError) {
      return reply.status(422).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid request payload',
        details: error.flatten(),
      })
    }

    if (normalized.validation) {
      return reply.status(422).send({
        code: 'VALIDATION_ERROR',
        message: 'Invalid request payload',
        details: normalized.validation,
      })
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return reply.status(409).send({
          code: 'CONFLICT',
          message: 'A record with these unique values already exists',
          details: error.meta,
        })
      }

      if (error.code === 'P2025') {
        return reply.status(404).send({ code: 'NOT_FOUND', message: 'Resource not found' })
      }

      if (error.code === 'P2003') {
        return reply.status(409).send({
          code: 'CONFLICT',
          message: 'Related records prevent this operation',
        })
      }
    }

    if (normalized.statusCode && normalized.statusCode < 500) {
      return reply.status(normalized.statusCode).send({
        code: normalized.code ?? 'REQUEST_ERROR',
        message: normalized.message,
      })
    }

    request.log.error({ err: error }, 'unhandled error')

    return reply.status(500).send({
      code: 'INTERNAL_SERVER_ERROR',
      message: env.NODE_ENV === 'production' ? 'Unexpected internal error' : normalized.message,
    })
  })
})
