import { prisma } from '../../lib/prisma.js'

type SeriesRow = { bucket: Date; count: bigint; quantity: number | null }

/**
 * Série diária de uma ação (quantidade somada e número de lançamentos por dia),
 * pela data em que a ação foi feita. Alimenta os gráficos da tela da ação.
 */
export async function buildMovementSeries(activityId: string) {
  const rows = await prisma.$queryRaw<SeriesRow[]>`
    SELECT date_trunc('day', m."movedAt") AS bucket, COUNT(*) AS count, SUM(m."quantity") AS quantity
    FROM "ActivityMovement" m
    WHERE m."activityId" = ${activityId}::uuid
    GROUP BY 1
    ORDER BY 1 ASC
  `

  return rows.map((row) => ({
    bucket: row.bucket.toISOString(),
    count: Number(row.count),
    quantity: Number(row.quantity ?? 0),
  }))
}
