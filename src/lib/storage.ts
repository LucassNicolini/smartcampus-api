import { randomUUID } from 'node:crypto'
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env, isStorageConfigured } from '../env.js'
import { slugify } from './slug.js'

let client: S3Client | null = null

function resolveEndpoint(): string {
  if (env.R2_ENDPOINT) return env.R2_ENDPOINT
  return `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
}

function getClient(): S3Client {
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: resolveEndpoint(),
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    })
  }

  return client
}

export type UploadTarget = 'university-map' | 'university-logo' | 'category-icon' | 'activity-cover'

const folders: Record<UploadTarget, string> = {
  'university-map': 'universities/maps',
  'university-logo': 'universities/logos',
  'category-icon': 'categories/icons',
  'activity-cover': 'activities/covers',
}

export function buildObjectKey(target: UploadTarget, fileName: string, scope?: string): string {
  const extension = fileName.includes('.') ? fileName.split('.').pop() : 'bin'
  const name = slugify(fileName.replace(/\.[^.]+$/, ''))
  const prefix = scope ? `${folders[target]}/${slugify(scope)}` : folders[target]

  return `${prefix}/${name}-${randomUUID()}.${extension}`
}

export function publicUrlFor(key: string): string {
  if (!env.R2_PUBLIC_URL) return key
  return `${env.R2_PUBLIC_URL.replace(/\/$/, '')}/${key}`
}

export function storageEnabled(): boolean {
  return isStorageConfigured
}

export async function createPresignedUpload(input: {
  key: string
  contentType: string
  expiresIn?: number
}): Promise<{ uploadUrl: string; key: string; publicUrl: string; expiresIn: number }> {
  const expiresIn = input.expiresIn ?? 600

  const command = new PutObjectCommand({
    Bucket: env.R2_BUCKET,
    Key: input.key,
    ContentType: input.contentType,
  })

  const uploadUrl = await getSignedUrl(getClient(), command, { expiresIn })

  return {
    uploadUrl,
    key: input.key,
    publicUrl: publicUrlFor(input.key),
    expiresIn,
  }
}

export async function deleteObject(key: string): Promise<void> {
  await getClient().send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET, Key: key }))
}
