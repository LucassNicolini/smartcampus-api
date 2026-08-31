import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { env } from '../../env.js'
import { AppError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { presignedUploadSchema, uploadConfigSchema } from '../../schemas/entities.js'
import { authErrors, errorResponses, noContentSchema } from '../../schemas/responses.js'
import {
  buildObjectKey,
  createPresignedUpload,
  deleteObject,
  storageEnabled,
} from '../../lib/storage.js'

const presignSchema = z.object({
  target: z.enum(['university-map', 'university-logo', 'category-icon', 'activity-cover']),
  fileName: z.string().min(1).max(200),
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  size: z.coerce.number().int().positive().optional(),
})

export async function uploadsRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.addHook('preHandler', app.authenticate)

  typed.get(
    '/config',
    {
      schema: {
        tags: ['uploads'],
        operationId: 'getUploadConfig',
        summary: 'Informa se o armazenamento de imagens está configurado',
        description:
          'Enquanto as variáveis R2_* não estiverem preenchidas no .env, enabled vem false e o front esconde os campos de upload, seguindo com URLs informadas manualmente.',
        security: [{ bearerAuth: [] }],
        response: {
          200: uploadConfigSchema,
          ...authErrors,
        },
      },
    },
    async () => ({
      enabled: storageEnabled(),
      bucket: storageEnabled() ? env.R2_BUCKET : null,
      publicUrl: storageEnabled() ? env.R2_PUBLIC_URL : null,
      maxSize: env.R2_UPLOAD_MAX_SIZE,
    }),
  )

  typed.post(
    '/presign',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'),
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['uploads'],
        operationId: 'createPresignedUpload',
        summary: 'Gera uma URL pré-assinada para enviar uma imagem ao bucket R2',
        description: `O arquivo vai direto do navegador para o bucket, sem passar pela API:

1. Chame esta rota com o destino (\`university-map\`, \`university-logo\`, \`university-login-image\`, \`university-favicon\`, \`category-icon\` ou \`activity-cover\`), o nome do arquivo e o content-type.
2. Envie o arquivo com \`PUT\` para a \`uploadUrl\` devolvida, usando o mesmo content-type.
3. Salve a \`publicUrl\` no cadastro correspondente (por exemplo em PUT /universities/current/map).

A chave do objeto é prefixada pelo slug da universidade, o que mantém os arquivos separados por instituição. Devolve 503 quando o R2 não está configurado. Requer UNIVERSITY_ADMIN, ACTION_MANAGER ou PROJECT_MANAGER.`,
        body: presignSchema,
        security: [{ bearerAuth: [] }],
        response: {
          200: presignedUploadSchema,
          ...errorResponses(401, 403, 413, 422, 429, 503),
        },
      },
    },
    async (request) => {
      if (!storageEnabled()) {
        throw new AppError(
          'Object storage is not configured. Fill the R2 variables in the .env file.',
          503,
          'STORAGE_NOT_CONFIGURED',
        )
      }

      const { target, fileName, contentType, size } = request.body

      if (size && size > env.R2_UPLOAD_MAX_SIZE) {
        throw new AppError('File exceeds the maximum allowed size', 413, 'FILE_TOO_LARGE')
      }

      const universityId = request.tenantId()

      const university = await prisma.university.findUniqueOrThrow({
        where: { id: universityId },
        select: { slug: true },
      })

      const key = buildObjectKey(target, fileName, university.slug)

      return createPresignedUpload({ key, contentType })
    },
  )

  typed.delete(
    '/',
    {
      preHandler: app.authorize('UNIVERSITY_ADMIN'),
      schema: {
        tags: ['uploads'],
        operationId: 'deleteUpload',
        summary: 'Remove um objeto do bucket',
        description:
          'A chave precisa conter o slug da universidade da sessão, o que impede apagar arquivos de outra instituição. Requer UNIVERSITY_ADMIN.',
        querystring: z.object({
          key: z.string().min(1).describe('Chave do objeto devolvida no upload pré-assinado'),
        }),
        security: [{ bearerAuth: [] }],
        response: {
          204: noContentSchema,
          ...errorResponses(401, 403, 422, 429, 503),
        },
      },
    },
    async (request, reply) => {
      if (!storageEnabled()) {
        throw new AppError(
          'Object storage is not configured. Fill the R2 variables in the .env file.',
          503,
          'STORAGE_NOT_CONFIGURED',
        )
      }

      const universityId = request.tenantId()

      const university = await prisma.university.findUniqueOrThrow({
        where: { id: universityId },
        select: { slug: true },
      })

      if (!request.query.key.includes(university.slug)) {
        throw new AppError('This object does not belong to your university', 403, 'FORBIDDEN')
      }

      await deleteObject(request.query.key)

      return reply.status(204).send(null)
    },
  )
}
