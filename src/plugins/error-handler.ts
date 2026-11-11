import { Prisma } from '@prisma/client'
import type { FastifyError, FastifyInstance } from 'fastify'
import fp from 'fastify-plugin'
import { ZodError } from 'zod'
import { AppError } from '../lib/errors.js'

type NormalizedError = FastifyError & { validation?: unknown }

const requestErrorMessages: Record<number, string> = {
  400: 'A requisição é inválida.',
  401: 'Entre na sua conta para continuar.',
  403: 'Você não tem permissão para realizar esta operação.',
  404: 'Recurso não encontrado.',
  409: 'Já existe um registro com esses dados.',
  413: 'O conteúdo enviado excede o tamanho permitido.',
  415: 'O formato do conteúdo enviado não é aceito.',
  429: 'Muitas solicitações. Aguarde um momento e tente novamente.',
}

export const errorHandler = fp(async (app: FastifyInstance) => {
  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send({
      code: 'ROUTE_NOT_FOUND',
      message: 'Rota não encontrada.',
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
        message: 'Revise os dados enviados.',
        details: error.flatten(),
      })
    }

    if (normalized.validation) {
      return reply.status(422).send({
        code: 'VALIDATION_ERROR',
        message: 'Revise os dados enviados.',
        details: normalized.validation,
      })
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return reply.status(409).send({
          code: 'CONFLICT',
          message: 'Já existe um registro com esses dados.',
          details: error.meta,
        })
      }

      if (error.code === 'P2025') {
        return reply.status(404).send({ code: 'NOT_FOUND', message: 'Recurso não encontrado.' })
      }

      if (error.code === 'P2003') {
        return reply.status(409).send({
          code: 'CONFLICT',
          message: 'Há registros vinculados que impedem esta operação.',
        })
      }
    }

    if (normalized.statusCode && normalized.statusCode < 500) {
      return reply.status(normalized.statusCode).send({
        code: normalized.code ?? 'REQUEST_ERROR',
        message:
          requestErrorMessages[normalized.statusCode] ?? 'Não foi possível atender à solicitação.',
      })
    }

    request.log.error({ err: error }, 'Erro inesperado ao atender à solicitação')

    return reply.status(500).send({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Ocorreu um erro interno. Tente novamente.',
    })
  })
})
