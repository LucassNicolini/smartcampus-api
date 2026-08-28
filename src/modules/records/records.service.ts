import type { ActivityMetric, RecordSource } from '@prisma/client'
import { NotFoundError, UnprocessableError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { publish } from '../../ws/hub.js'

export type RecordValueInput = {
  metricId?: string | null
  metricKey?: string | null
  value: number | string | boolean
  recordedAt?: Date
  note?: string | null
  metadata?: Record<string, unknown> | null
}

type ResolvedMetric = Pick<ActivityMetric, 'id' | 'key' | 'valueType' | 'label'>

function buildValueColumns(metric: ResolvedMetric, value: number | string | boolean) {
  if (metric.valueType === 'BOOLEAN') {
    const parsed =
      typeof value === 'boolean'
        ? value
        : typeof value === 'string'
          ? value === 'true'
          : value !== 0

    return { numericValue: parsed ? 1 : 0, boolValue: parsed, textValue: null }
  }

  if (metric.valueType === 'TEXT') {
    return { numericValue: null, boolValue: null, textValue: String(value) }
  }

  const numeric = typeof value === 'number' ? value : Number(value)

  if (Number.isNaN(numeric)) {
    throw new UnprocessableError(`The measurement "${metric.label}" expects a numeric value`)
  }

  return {
    numericValue: metric.valueType === 'INTEGER' ? Math.trunc(numeric) : numeric,
    boolValue: null,
    textValue: null,
  }
}

export async function createActivityRecords(input: {
  activityId: string
  universityId: string
  records: RecordValueInput[]
  source: RecordSource
  createdById?: string | null
}) {
  const metrics = await prisma.activityMetric.findMany({
    where: { activityId: input.activityId },
    select: { id: true, key: true, valueType: true, label: true },
  })

  if (metrics.length === 0) {
    throw new UnprocessableError('This activity has no measurement configured yet')
  }

  const byId = new Map(metrics.map((metric) => [metric.id, metric]))
  const byKey = new Map(metrics.map((metric) => [metric.key, metric]))

  const data = input.records.map((record) => {
    const metric = record.metricId
      ? byId.get(record.metricId)
      : record.metricKey
        ? byKey.get(record.metricKey)
        : undefined

    if (!metric) {
      throw new UnprocessableError(
        `Measurement ${record.metricId ?? record.metricKey ?? 'unknown'} is not configured for this activity`,
      )
    }

    return {
      activityId: input.activityId,
      metricId: metric.id,
      recordedAt: record.recordedAt ?? new Date(),
      note: record.note ?? null,
      metadata: (record.metadata ?? undefined) as never,
      source: input.source,
      createdById: input.createdById ?? null,
      ...buildValueColumns(metric, record.value),
    }
  })

  const created = await prisma.$transaction(
    data.map((item) =>
      prisma.activityRecord.create({
        data: item,
        include: { metric: { select: { id: true, key: true, label: true, unit: true } } },
      }),
    ),
  )

  publish({
    event: 'record.created',
    universityId: input.universityId,
    activityId: input.activityId,
    payload: {
      activityId: input.activityId,
      count: created.length,
      records: created.map((record) => ({
        id: record.id,
        metricId: record.metricId,
        metricKey: record.metric.key,
        numericValue: record.numericValue,
        textValue: record.textValue,
        boolValue: record.boolValue,
        recordedAt: record.recordedAt.toISOString(),
      })),
    },
  })

  return created
}

export async function findActivityForScope(input: {
  universityId: string
  activityId?: string
  activitySlug?: string
}) {
  const activity = input.activityId
    ? await prisma.activity.findFirst({
        where: { id: input.activityId, universityId: input.universityId },
        select: { id: true, universityId: true },
      })
    : input.activitySlug
      ? await prisma.activity.findFirst({
          where: { slug: input.activitySlug, universityId: input.universityId },
          select: { id: true, universityId: true },
        })
      : null

  if (!activity) throw new NotFoundError('Activity')

  return activity
}
