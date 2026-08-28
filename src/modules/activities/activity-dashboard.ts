import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'

export type Granularity = 'hour' | 'day' | 'week' | 'month'

const allowedGranularity: Record<Granularity, string> = {
  hour: 'hour',
  day: 'day',
  week: 'week',
  month: 'month',
}

type BucketRow = {
  bucket: Date
  metricId: string
  sum: number | null
  avg: number | null
  min: number | null
  max: number | null
  count: bigint
}

type TotalRow = {
  metricId: string
  sum: number | null
  avg: number | null
  min: number | null
  max: number | null
  count: bigint
  firstAt: Date | null
  lastAt: Date | null
}

export type MetricSummary = {
  metricId: string
  key: string
  label: string
  unit: string | null
  valueType: string
  aggregation: string
  chartType: string
  colorHex: string
  targetValue: number | null
  total: number
  average: number | null
  min: number | null
  max: number | null
  last: number | null
  count: number
  firstRecordAt: string | null
  lastRecordAt: string | null
  highlight: number | null
  series: { bucket: string; value: number; count: number }[]
}

export type ActivityDashboard = {
  activityId: string
  granularity: Granularity
  from: string | null
  to: string | null
  totals: {
    records: number
    metrics: number
    lastRecordAt: string | null
  }
  metrics: MetricSummary[]
}

function pickAggregated(
  aggregation: string,
  row: { sum: number | null; avg: number | null; min: number | null; max: number | null },
  count: number,
  last: number | null,
): number {
  switch (aggregation) {
    case 'AVG':
      return row.avg ?? 0
    case 'MIN':
      return row.min ?? 0
    case 'MAX':
      return row.max ?? 0
    case 'LAST':
      return last ?? 0
    case 'COUNT':
      return count
    default:
      return row.sum ?? 0
  }
}

export async function buildActivityDashboard(input: {
  activityId: string
  granularity?: Granularity
  from?: Date
  to?: Date
}): Promise<ActivityDashboard> {
  const granularity = input.granularity ?? 'day'
  const truncUnit = allowedGranularity[granularity]

  const metrics = await prisma.activityMetric.findMany({
    where: { activityId: input.activityId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  })

  const conditions: Prisma.Sql[] = [Prisma.sql`"activityId" = ${input.activityId}::uuid`]
  if (input.from) conditions.push(Prisma.sql`"recordedAt" >= ${input.from}`)
  if (input.to) conditions.push(Prisma.sql`"recordedAt" <= ${input.to}`)
  const whereSql = Prisma.join(conditions, ' AND ')

  const [buckets, totals] = await Promise.all([
    prisma.$queryRaw<BucketRow[]>`
      SELECT date_trunc(${Prisma.raw(`'${truncUnit}'`)}, "recordedAt") AS bucket,
             "metricId",
             SUM("numericValue") AS sum,
             AVG("numericValue") AS avg,
             MIN("numericValue") AS min,
             MAX("numericValue") AS max,
             COUNT(*) AS count
      FROM "ActivityRecord"
      WHERE ${whereSql}
      GROUP BY 1, 2
      ORDER BY 1 ASC
    `,
    prisma.$queryRaw<TotalRow[]>`
      SELECT "metricId",
             SUM("numericValue") AS sum,
             AVG("numericValue") AS avg,
             MIN("numericValue") AS min,
             MAX("numericValue") AS max,
             COUNT(*) AS count,
             MIN("recordedAt") AS "firstAt",
             MAX("recordedAt") AS "lastAt"
      FROM "ActivityRecord"
      WHERE ${whereSql}
      GROUP BY 1
    `,
  ])

  const lastRecords = await prisma.activityRecord.findMany({
    where: {
      activityId: input.activityId,
      ...(input.from ? { recordedAt: { gte: input.from } } : {}),
      ...(input.to ? { recordedAt: { lte: input.to } } : {}),
    },
    orderBy: { recordedAt: 'desc' },
    distinct: ['metricId'],
    select: { metricId: true, numericValue: true, recordedAt: true },
  })

  const lastByMetric = new Map(lastRecords.map((record) => [record.metricId, record]))
  const totalByMetric = new Map(totals.map((row) => [row.metricId, row]))

  const summaries: MetricSummary[] = metrics.map((metric) => {
    const totalRow = totalByMetric.get(metric.id)
    const count = Number(totalRow?.count ?? 0)
    const last = lastByMetric.get(metric.id)?.numericValue ?? null

    const series = buckets
      .filter((bucket) => bucket.metricId === metric.id)
      .map((bucket) => ({
        bucket: bucket.bucket.toISOString(),
        value: Number(
          pickAggregated(metric.aggregation, bucket, Number(bucket.count), bucket.max ?? null) ?? 0,
        ),
        count: Number(bucket.count),
      }))

    const base = {
      sum: totalRow?.sum === undefined ? null : Number(totalRow?.sum ?? 0),
      avg: totalRow?.avg === undefined || totalRow?.avg === null ? null : Number(totalRow.avg),
      min: totalRow?.min === undefined || totalRow?.min === null ? null : Number(totalRow.min),
      max: totalRow?.max === undefined || totalRow?.max === null ? null : Number(totalRow.max),
    }

    return {
      metricId: metric.id,
      key: metric.key,
      label: metric.label,
      unit: metric.unit,
      valueType: metric.valueType,
      aggregation: metric.aggregation,
      chartType: metric.chartType,
      colorHex: metric.colorHex,
      targetValue: metric.targetValue,
      total: base.sum ?? 0,
      average: base.avg,
      min: base.min,
      max: base.max,
      last,
      count,
      firstRecordAt: totalRow?.firstAt ? totalRow.firstAt.toISOString() : null,
      lastRecordAt: totalRow?.lastAt ? totalRow.lastAt.toISOString() : null,
      highlight: count > 0 ? pickAggregated(metric.aggregation, base, count, last) : null,
      series,
    }
  })

  const lastRecordAt = summaries.reduce<string | null>((acc, metric) => {
    if (!metric.lastRecordAt) return acc
    if (!acc) return metric.lastRecordAt
    return metric.lastRecordAt > acc ? metric.lastRecordAt : acc
  }, null)

  return {
    activityId: input.activityId,
    granularity,
    from: input.from ? input.from.toISOString() : null,
    to: input.to ? input.to.toISOString() : null,
    totals: {
      records: summaries.reduce((acc, metric) => acc + metric.count, 0),
      metrics: summaries.length,
      lastRecordAt,
    },
    metrics: summaries,
  }
}
