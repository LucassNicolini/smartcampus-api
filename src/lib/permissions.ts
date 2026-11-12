import type { ActivityType, Prisma, UserRole } from '@prisma/client'
import type { AuthContext } from '../plugins/auth.js'

export function isAdministrator(role: UserRole): boolean {
  return role === 'SUPER_ADMIN' || role === 'UNIVERSITY_ADMIN'
}

export function managedActivityType(role: UserRole): ActivityType | undefined {
  if (role === 'ACTION_MANAGER') return 'ACTION'
  if (role === 'PROJECT_MANAGER') return 'PROJECT'
  return undefined
}

/** Always intersect request filters with this scope; a filter must never widen access. */
export function activityAccessWhere(
  auth: Pick<AuthContext, 'role' | 'userId'>,
  universityId: string,
): Prisma.ActivityWhereInput {
  return {
    universityId,
    ...(isAdministrator(auth.role)
      ? {}
      : { type: managedActivityType(auth.role), responsibles: { some: { userId: auth.userId } } }),
  }
}
