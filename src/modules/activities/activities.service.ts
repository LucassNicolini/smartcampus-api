import type { ActivityKind, Prisma, UserRole } from '@prisma/client'
import { ForbiddenError, UnprocessableError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'
import { slugify } from '../../lib/slug.js'
import type { activityMetricInputSchema } from './activities.schemas.js'
import type { z } from 'zod'

export type ActivityMetricInput = z.infer<typeof activityMetricInputSchema>

export const activityInclude = {
  categories: {
    include: {
      category: {
        select: {
          id: true,
          slug: true,
          name: true,
          colorHex: true,
          iconUrl: true,
          sdgNumber: true,
          isSystem: true,
        },
      },
    },
  },
  metrics: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    include: { _count: { select: { records: true } } },
  },
  responsibles: {
    orderBy: { user: { name: 'asc' } },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
    },
  },
  university: { select: { id: true, slug: true, name: true, mapImageUrl: true } },
  _count: { select: { records: true } },
} satisfies Prisma.ActivityInclude

const kindByRole = {
  ACTION_MANAGER: 'ACTION',
  PROJECT_MANAGER: 'PROJECT',
} as const

export function assertRoleCanManageKind(role: UserRole, kind: ActivityKind): void {
  const allowed = kindByRole[role as keyof typeof kindByRole]

  if (allowed && allowed !== kind) {
    throw new ForbiddenError(
      allowed === 'ACTION' ? 'This user only manages actions' : 'This user only manages projects',
    )
  }
}

export async function assertRoleCanManageActivity(
  role: UserRole,
  activityId: string,
): Promise<void> {
  if (!(role in kindByRole)) return

  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { kind: true },
  })

  if (activity) assertRoleCanManageKind(role, activity.kind)
}

export async function assertCategoriesAvailable(
  universityId: string,
  categoryIds: string[],
): Promise<void> {
  const unique = Array.from(new Set(categoryIds))

  const found = await prisma.category.count({
    where: {
      id: { in: unique },
      isActive: true,
      OR: [{ universityId }, { universityId: null, isSystem: true }],
    },
  })

  if (found !== unique.length) {
    throw new UnprocessableError('One or more categories are not available for this university')
  }
}

export async function assertResponsiblesBelong(
  universityId: string,
  responsibleIds?: string[] | null,
): Promise<void> {
  if (!responsibleIds || responsibleIds.length === 0) return

  const unique = Array.from(new Set(responsibleIds))

  const found = await prisma.user.count({ where: { id: { in: unique }, universityId } })

  if (found !== unique.length) {
    throw new UnprocessableError('One or more responsible users do not belong to this university')
  }
}

export async function resolveMetricsInput(
  universityId: string,
  metrics: ActivityMetricInput[],
): Promise<Prisma.ActivityMetricCreateWithoutActivityInput[]> {
  if (metrics.length === 0) return []

  const templateIds = metrics
    .map((metric) => metric.templateId)
    .filter((value): value is string => Boolean(value))

  const templates = templateIds.length
    ? await prisma.metricTemplate.findMany({
        where: { id: { in: templateIds }, universityId },
      })
    : []

  if (templates.length !== new Set(templateIds).size) {
    throw new UnprocessableError('One or more metric templates do not belong to this university')
  }

  const templateById = new Map(templates.map((template) => [template.id, template]))
  const usedKeys = new Set<string>()

  return metrics.map((metric, index) => {
    const template = metric.templateId ? templateById.get(metric.templateId) : undefined
    const label = metric.label ?? template?.name ?? `metric-${index + 1}`

    let key = metric.key ?? slugify(template?.slug ?? label)
    let attempt = 1

    while (usedKeys.has(key)) {
      attempt += 1
      key = `${metric.key ?? slugify(label)}-${attempt}`
    }

    usedKeys.add(key)

    return {
      key,
      label,
      description: metric.description ?? template?.description ?? null,
      unit: metric.unit ?? template?.unit ?? null,
      valueType: metric.valueType ?? template?.valueType ?? 'NUMBER',
      aggregation: metric.aggregation ?? template?.aggregation ?? 'SUM',
      chartType: metric.chartType ?? template?.chartType ?? 'LINE',
      colorHex: metric.colorHex ?? template?.colorHex ?? '#0f766e',
      targetValue: metric.targetValue ?? null,
      isRequired: metric.isRequired ?? false,
      position: metric.position ?? index,
      ...(metric.templateId ? { template: { connect: { id: metric.templateId } } } : {}),
    }
  })
}

type SerializableActivity = {
  categories: { category: unknown }[]
  responsibles?: { user: unknown }[]
}

export function serializeActivity<T extends SerializableActivity>(
  activity: T,
): Omit<T, 'categories' | 'responsibles'> & {
  categories: T['categories'][number]['category'][]
  responsibles: NonNullable<T['responsibles']>[number]['user'][]
} {
  const { categories, responsibles, ...rest } = activity

  return {
    ...rest,
    categories: categories.map((item) => item.category),
    responsibles: (responsibles ?? []).map((item) => item.user) as NonNullable<
      T['responsibles']
    >[number]['user'][],
  }
}
