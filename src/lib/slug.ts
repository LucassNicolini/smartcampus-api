import { randomUUID } from 'node:crypto'

export function slugify(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')

  return base.length > 0 ? base.slice(0, 80) : randomUUID().slice(0, 8)
}

type SlugExistsFn = (slug: string) => Promise<boolean>

export async function buildUniqueSlug(value: string, exists: SlugExistsFn): Promise<string> {
  const base = slugify(value)
  let candidate = base
  let attempt = 1

  while (await exists(candidate)) {
    attempt += 1
    candidate = `${base}-${attempt}`

    if (attempt > 50) {
      candidate = `${base}-${randomUUID().slice(0, 6)}`
      break
    }
  }

  return candidate
}
