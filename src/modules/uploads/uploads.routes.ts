import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { env } from '../../env.js'
import { AppError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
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
        summary: 'Check whether the object storage is configured',
        security: [{ bearerAuth: [] }],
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
      preHandler: app.authorize('UNIVERSITY_ADMIN', 'EDITOR'),
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['uploads'],
        summary: 'Create a presigned URL to upload a file to the R2 bucket',
        body: presignSchema,
        security: [{ bearerAuth: [] }],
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
        summary: 'Delete an object from the bucket',
        querystring: z.object({ key: z.string().min(1) }),
        security: [{ bearerAuth: [] }],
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

      return reply.status(204).send()
    },
  )
}
