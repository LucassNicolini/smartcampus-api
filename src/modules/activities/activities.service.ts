import type { ActivityType, Prisma, UserRole } from '@prisma/client'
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

const typeByRole = {
  ACTION_MANAGER: 'ACTION',
  PROJECT_MANAGER: 'PROJECT',
} as const

export function assertRoleCanManageActivityType(role: UserRole, type: ActivityType): void {
  const allowed = typeByRole[role as keyof typeof typeByRole]

  if (allowed && allowed !== type) {
    throw new ForbiddenError(
      allowed === 'ACTION' ? 'Seu perfil permite gerenciar apenas ações.' : 'Seu perfil permite gerenciar apenas projetos.',
    )
  }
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
    throw new UnprocessableError('Uma ou mais categorias não estão disponíveis para esta universidade.')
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
    throw new UnprocessableError('Um ou mais responsáveis não pertencem a esta universidade.')
  }
}

/**
 * Projetos exigem o link externo; em ações ele é sempre gravado como nulo.
 */
export function resolveExternalUrl(type: ActivityType, externalUrl?: string | null): string | null {
  if (type === 'ACTION') return null
  if (!externalUrl) throw new UnprocessableError('Informe o link externo do projeto.')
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
