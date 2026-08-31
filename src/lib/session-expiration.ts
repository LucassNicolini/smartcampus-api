function timeZoneOffsetInMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  const parts = formatter.formatToParts(date)
  const values: Record<string, number> = {}

  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value)
  }

  const asUtc = Date.UTC(
    values.year ?? 1970,
    (values.month ?? 1) - 1,
    values.day ?? 1,
    values.hour === 24 ? 0 : (values.hour ?? 0),
    values.minute ?? 0,
    values.second ?? 0,
  )

  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

export function endOfDayIn(timeZone: string, reference: Date = new Date()): Date {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  const offset = timeZoneOffsetInMs(reference, zone)
  const wallClock = new Date(reference.getTime() + offset)

  const nextMidnightAsUtc = Date.UTC(
    wallClock.getUTCFullYear(),
    wallClock.getUTCMonth(),
    wallClock.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  )

  const firstGuess = new Date(nextMidnightAsUtc - offset)
  const guessOffset = timeZoneOffsetInMs(firstGuess, zone)

  if (guessOffset === offset) return firstGuess

  return new Date(nextMidnightAsUtc - guessOffset)
}

export function sessionExpiration(
  timeZone: string,
  reference: Date = new Date(),
): { expiresAt: Date; expiresInSeconds: number } {
  const expiresAt = endOfDayIn(timeZone, reference)
  const expiresInSeconds = Math.max(
    1,
    Math.round((expiresAt.getTime() - reference.getTime()) / 1000),
  )

  return { expiresAt, expiresInSeconds }
}
