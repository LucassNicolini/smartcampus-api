import type { WebSocket } from 'ws'

export type RealtimeEvent =
  | 'movement.created'
  | 'activity.created'
  | 'activity.updated'
  | 'category.changed'
  | 'university.updated'

export type RealtimeMessage = {
  event: RealtimeEvent
  channel: string
  universityId: string
  activityId?: string
  payload?: unknown
  at: string
}

const channels = new Map<string, Set<WebSocket>>()
const sockets = new Map<WebSocket, Set<string>>()

export function universityChannel(universityId: string): string {
  return `university:${universityId}`
}

/** Managers only need invalidation notices; never send another activity's data here. */
export function managerUniversityChannel(universityId: string): string {
  return `managed-university:${universityId}`
}

/**
 * Canal aberto (sem token) usado pelo mapa público. Recebe só o nome do evento e os ids,
 * sem payload, para as telas públicas saberem quando buscar os dados de novo.
 */
export function publicUniversityChannel(universityId: string): string {
  return `public-university:${universityId}`
}

export function activityChannel(activityId: string): string {
  return `activity:${activityId}`
}

export function subscribe(socket: WebSocket, channel: string): void {
  const current = channels.get(channel) ?? new Set<WebSocket>()
  current.add(socket)
  channels.set(channel, current)

  const owned = sockets.get(socket) ?? new Set<string>()
  owned.add(channel)
  sockets.set(socket, owned)
}

export function unsubscribe(socket: WebSocket, channel: string): void {
  channels.get(channel)?.delete(socket)
  if (channels.get(channel)?.size === 0) channels.delete(channel)
  sockets.get(socket)?.delete(channel)
}

export function removeSocket(socket: WebSocket): void {
  const owned = sockets.get(socket)
  if (!owned) return

  for (const channel of owned) {
    channels.get(channel)?.delete(socket)
    if (channels.get(channel)?.size === 0) channels.delete(channel)
  }

  sockets.delete(socket)
}

export function subscriptionsOf(socket: WebSocket): string[] {
  return Array.from(sockets.get(socket) ?? [])
}

export function connectionCount(): number {
  return sockets.size
}

function send(channel: string, message: RealtimeMessage): void {
  const listeners = channels.get(channel)
  if (!listeners || listeners.size === 0) return

  const data = JSON.stringify({ ...message, channel })

  for (const socket of listeners) {
    if (socket.readyState === socket.OPEN) socket.send(data)
  }
}

export function publish(input: {
  event: RealtimeEvent
  universityId: string
  activityId?: string
  payload?: unknown
}): void {
  const message: RealtimeMessage = {
    event: input.event,
    channel: '',
    universityId: input.universityId,
    activityId: input.activityId,
    payload: input.payload,
    at: new Date().toISOString(),
  }

  send(universityChannel(input.universityId), message)
  send(managerUniversityChannel(input.universityId), {
    ...message,
    activityId: undefined,
    payload: undefined,
  })
  send(publicUniversityChannel(input.universityId), { ...message, payload: undefined })

  if (input.activityId) {
    send(activityChannel(input.activityId), message)
  }
}
