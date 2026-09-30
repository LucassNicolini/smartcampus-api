import type { ActivityKind, Prisma, UserRole } from '@prisma/client'
import { ForbiddenError, UnprocessableError } from '../../lib/errors.js'
import { prisma } from '../../lib/prisma.js'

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
  responsibles: {
    orderBy: { user: { name: 'asc' } },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  },
  university: { select: { id: true, slug: true, name: true, mapImageUrl: true } },
  _count: { select: { movements: true } },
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

/**
 * Projetos exigem o link externo; em ações ele é sempre gravado como nulo.
 */
export function resolveExternalUrl(kind: ActivityKind, externalUrl?: string | null): string | null {
  if (kind === 'ACTION') return null
  if (!externalUrl) throw new UnprocessableError('Projects require an external link (externalUrl)')
  return externalUrl
}

/**
 * Anexa a soma das quantidades movimentadas (movementsTotal) em cada atividade.
 */
export async function withMovementTotals<T extends { id: string }>(
  activities: T[],
): Promise<(T & { movementsTotal: number })[]> {
  if (activities.length === 0) return []

  const sums = await prisma.activityMovement.groupBy({
    by: ['activityId'],
    where: { activityId: { in: activities.map((activity) => activity.id) } },
    _sum: { quantity: true },
  })

  const totalById = new Map(sums.map((row) => [row.activityId, row._sum.quantity ?? 0]))

  return activities.map((activity) => ({
    ...activity,
    movementsTotal: totalById.get(activity.id) ?? 0,
  }))
}

export async function withMovementTotal<T extends { id: string }>(
  activity: T,
): Promise<T & { movementsTotal: number }> {
  const [result] = await withMovementTotals([activity])
  return result as T & { movementsTotal: number }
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
