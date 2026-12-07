/* global process */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, before, test } from 'node:test'

// These integration checks exercise Fastify validation, authorization and serialization
// with an isolated repository double. No database or uploaded files are changed.
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test'
process.env.JWT_SECRET = 'local-permission-regression-test-secret'
const { buildApp } = await import('../src/app.ts')
const { prisma } = await import('../src/lib/prisma.ts')
const { Prisma } = await import('@prisma/client')
const { publish } = await import('../src/ws/hub.ts')

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const universityId = uuid(1)
const categoryId = uuid(2)
const identities = {
  UNIVERSITY_ADMIN: uuid(10),
  ACTION_MANAGER: uuid(11),
  PROJECT_MANAGER: uuid(12),
  SUPER_ADMIN: uuid(13),
}
const university = {
  id: universityId,
  slug: 'test',
  name: 'Test University',
  city: null,
  state: null,
  timezone: 'America/Sao_Paulo',
  contactEmail: null,
  mapImageUrl: '/campus-map.svg',
  mapDescription: null,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  _count: { activities: 999, users: 999, categories: 999 },
}
function activity(n, type, responsibleId, tenant = universityId) {
  return {
    id: uuid(n),
    universityId: tenant,
    slug: `activity-${n}`,
    title: `Activity ${n}`,
    summary: null,
    description: null,
    type,
    status: 'ACTIVE',
    locationLabel: null,
    mapX: 50,
    mapY: 50,
    startDate: null,
    endDate: null,
    isPublic: false,
    externalUrl: type === 'PROJECT' ? 'https://example.com/project' : null,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    categories: [],
    responsibles: [
      {
        userId: responsibleId,
        user: { id: responsibleId, name: 'Manager', email: 'test@example.com' },
      },
    ],
    university,
    _count: { movements: 0 },
  }
}
const rows = [
  activity(101, 'ACTION', identities.ACTION_MANAGER),
  activity(102, 'ACTION', uuid(99)),
  activity(103, 'PROJECT', identities.PROJECT_MANAGER),
  activity(104, 'PROJECT', identities.ACTION_MANAGER), // Assigned, but wrong role type.
  activity(105, 'ACTION', identities.ACTION_MANAGER, uuid(999)), // Another tenant.
]
const movements = rows.map((row, index) => ({
  id: uuid(200 + index),
  activityId: row.id,
  name: 'Movement',
  description: 'Done',
  quantity: index + 1,
  movedAt: new Date(),
  createdAt: new Date(),
  createdById: identities.UNIVERSITY_ADMIN,
  createdBy: { id: identities.UNIVERSITY_ADMIN, name: 'Admin' },
  activity: row,
}))

function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND')
      return (Array.isArray(value) ? value : [value]).every((part) => matches(row, part))
    if (key === 'OR') return value.some((part) => matches(row, part))
    if (key === 'responsibles') return row.responsibles.some((r) => r.userId === value.some.userId)
    if (key === 'activity') return matches(row.activity, value)
    if (value && typeof value === 'object') {
      if ('in' in value) return value.in.includes(row[key])
      if ('not' in value) return row[key] !== value.not
      if ('contains' in value)
        return String(row[key] ?? '')
          .toLowerCase()
          .includes(value.contains.toLowerCase())
      if ('gte' in value || 'lte' in value)
        return (!value.gte || row[key] >= value.gte) && (!value.lte || row[key] <= value.lte)
    }
    return row[key] === value
  })
}
let savedActivity
let lastSeriesQuery
let categoryActivityScope
let app
const originalMethods = []
function replace(target, name, implementation) {
  originalMethods.push([target, name, target[name]])
  target[name] = implementation
}

before(async () => {
  replace(prisma.user, 'findUnique', async ({ where }) => {
    const role = Object.keys(identities).find((role) => identities[role] === where.id)
    return role ? { id: where.id, role, isActive: true, universityId } : null
  })
  replace(prisma.user, 'findMany', async () => [])
  replace(prisma.user, 'count', async ({ where }) => {
    if (where.responsibleFor)
      return rows.some((row) => matches(row, where.responsibleFor.some.activity)) ? 1 : 0
    return where.id?.in?.length ?? 4
  })
  replace(prisma.university, 'findUnique', async () => university)
  replace(prisma.university, 'findFirst', async ({ where }) =>
    matches(university, where) ? university : null,
  )
  replace(prisma.activity, 'findMany', async ({ where, skip = 0, take }) =>
    rows
      .filter((row) => matches(row, where))
      .slice(skip, take === undefined ? undefined : skip + take),
  )
  replace(
    prisma.activity,
    'findFirst',
    async ({ where }) => rows.find((row) => matches(row, where)) ?? null,
  )
  replace(
    prisma.activity,
    'count',
    async ({ where }) => rows.filter((row) => matches(row, where)).length,
  )
  replace(prisma.activity, 'groupBy', async ({ by, where }) => {
    const matching = rows.filter((row) => matches(row, where))
    return [...new Set(matching.map((row) => row[by[0]]))].map((key) => ({
      [by[0]]: key,
      _count: { _all: matching.filter((row) => row[by[0]] === key).length },
    }))
  })
  replace(prisma.activity, 'create', async ({ data }) => {
    savedActivity = data
    return {
      ...activity(999, data.type, identities.ACTION_MANAGER),
      ...data,
      categories: [],
      responsibles: [],
    }
  })
  replace(prisma.activity, 'update', async ({ where, data }) => {
    savedActivity = data
    return Object.assign(
      rows.find((row) => row.id === where.id),
      data,
    )
  })
  replace(prisma.category, 'count', async ({ where }) => where.id?.in?.length ?? 0)
  replace(prisma.category, 'findMany', async ({ select }) => {
    categoryActivityScope = select._count.select.activities.where.activity
    const total = rows.filter((row) => matches(row, categoryActivityScope)).length
    return total
      ? [
          {
            id: categoryId,
            universityId,
            slug: 'test-category',
            name: 'Test category',
            description: null,
            colorHex: '#0f766e',
            iconUrl: null,
            sdgNumber: null,
            isSystem: false,
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
            _count: { activities: total },
          },
        ]
      : []
  })
  replace(prisma.activityMovement, 'findMany', async ({ where, skip = 0, take }) =>
    movements
      .filter((row) => matches(row, where))
      .slice(skip, take === undefined ? undefined : skip + take),
  )
  replace(
    prisma.activityMovement,
    'count',
    async ({ where }) => movements.filter((row) => matches(row, where)).length,
  )
  replace(prisma.activityMovement, 'aggregate', async ({ where }) => {
    const filtered = movements.filter((row) => matches(row, where))
    return {
      _count: { _all: filtered.length },
      _sum: { quantity: filtered.reduce((sum, row) => sum + row.quantity, 0) },
    }
  })
  replace(prisma.activityMovement, 'groupBy', async () => [])
  replace(prisma.activityMovement, 'create', async ({ data }) => ({ ...movements[0], ...data }))
  replace(prisma, '$queryRaw', async (strings, ...values) => {
    lastSeriesQuery = Prisma.sql(strings, ...values)
    return []
  })
  app = await buildApp()
  await app.ready()
})
after(async () => {
  await app?.close()
  for (const [target, name, original] of originalMethods.reverse()) target[name] = original
  await prisma.$disconnect()
})
function request(role, url, method = 'GET', payload) {
  const token = app.jwt.sign({
    sub: identities[role],
    role,
    universityId,
    universitySlug: 'test',
    name: role,
    email: 'test@example.com',
  })
  return app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${token}` },
    payload,
  })
}

for (const [role, expected, typeTotals] of [
  ['UNIVERSITY_ADMIN', [101, 102, 103, 104], { ACTION: 2, PROJECT: 2 }],
  ['SUPER_ADMIN', [101, 102, 103, 104], { ACTION: 2, PROJECT: 2 }],
  ['ACTION_MANAGER', [101], { ACTION: 1 }],
  ['PROJECT_MANAGER', [103], { PROJECT: 1 }],
]) {
  test(`${role}: lists, map, movements and dashboard share the correct scope`, async () => {
    for (const url of ['/activities', '/activities/map']) {
      const result = await request(role, url)
      assert.equal(result.statusCode, 200, result.body)
      assert.deepEqual(
        result.json().data.map((row) => row.id),
        expected.map(uuid),
      )
    }
    const history = await request(role, '/movements')
    assert.equal(history.statusCode, 200, history.body)
    assert.deepEqual(
      history.json().data.map((row) => row.activityId),
      expected.map(uuid),
    )
    const overview = await request(role, '/dashboard/overview')
    assert.equal(overview.statusCode, 200, overview.body)
    assert.equal(overview.json().totals.activities, expected.length)
    assert.equal(overview.json().totals.movements, expected.length)
    assert.equal(overview.json().topCategories[0].total, expected.length)
    assert.deepEqual(
      Object.fromEntries(overview.json().byType.map(({ type, total }) => [type, total])),
      typeTotals,
    )
    assert.equal(categoryActivityScope.universityId, universityId)
    assert.deepEqual(
      overview.json().recentActivities.map((row) => row.id),
      expected.map(uuid),
    )
    if (role.endsWith('MANAGER')) {
      assert.match(lastSeriesQuery.sql, /EXISTS/)
      assert.match(lastSeriesQuery.sql, /a\."type" = .*::"ActivityType"/)
      assert.ok(lastSeriesQuery.values.includes(identities[role]))
      assert.equal(categoryActivityScope.responsibles.some.userId, identities[role])
      assert.ok(lastSeriesQuery.values.includes(role === 'ACTION_MANAGER' ? 'ACTION' : 'PROJECT'))
      const current = await request(role, '/universities/current')
      assert.equal(current.json()._count.activities, expected.length)
      assert.notEqual(current.json()._count.users, 999)
    } else {
      assert.doesNotMatch(lastSeriesQuery.sql, /ActivityResponsible/)
      assert.equal(categoryActivityScope.responsibles, undefined)
    }
  })
}

test('public map filters activities and category totals by type', async () => {
  const visible = [
    { ...activity(110, 'ACTION', identities.ACTION_MANAGER), isPublic: true },
    { ...activity(111, 'PROJECT', identities.PROJECT_MANAGER), isPublic: true },
  ]
  rows.push(...visible)
  try {
    for (const { id, type } of visible) {
      const base = '/api/v1/public/universities/test'
      const result = await app.inject({ url: `${base}/activities?type=${type}` })
      assert.equal(result.statusCode, 200, result.body)
      assert.deepEqual(
        result.json().data.map((row) => ({ id: row.id, type: row.type })),
        [{ id, type }],
      )

      const categories = await app.inject({ url: `${base}/categories?type=${type}` })
      assert.equal(categories.statusCode, 200, categories.body)
      assert.equal(categories.json().data[0].total, 1)
    }
  } finally {
    rows.splice(-visible.length)
  }
})

test('public movement history includes records beyond the first 200 without mixing actions', async () => {
  const visible = { ...activity(112, 'ACTION', identities.ACTION_MANAGER), isPublic: true }
  const extra = Array.from({ length: 205 }, (_, index) => ({
    ...movements[0],
    id: uuid(1000 + index),
    activityId: visible.id,
    activity: visible,
  }))
  rows.push(visible)
  movements.push(...extra)
  try {
    const base = `/api/v1/public/universities/test/activities/${visible.slug}/movements`
    const first = await app.inject({ url: `${base}?limit=200` })
    const second = await app.inject({ url: `${base}?limit=200&offset=200` })
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(second.statusCode, 200, second.body)
    assert.deepEqual(
      first.json().data.map((row) => row.id),
      extra.slice(0, 200).map((row) => row.id),
    )
    assert.deepEqual(
      second.json().data.map((row) => row.id),
      extra.slice(200).map((row) => row.id),
    )
    assert.equal(first.json().total, 205)
    assert.equal(second.json().total, 205)
    assert.equal(second.json().totalQuantity, 205)
    assert.equal((await app.inject({ url: `${base}?offset=-1` })).statusCode, 422)
    assert.equal((await app.inject({ url: `${base}?limit=201` })).statusCode, 422)
  } finally {
    rows.pop()
    movements.splice(-extra.length)
  }
})

test('pagination defaults to ten and page two does not repeat results', async () => {
  const extra = Array.from({ length: 10 }, (_, index) =>
    activity(300 + index, 'ACTION', identities.ACTION_MANAGER),
  )
  rows.push(...extra)
  try {
    const first = (await request('ACTION_MANAGER', '/activities')).json()
    const second = (await request('ACTION_MANAGER', '/activities?page=2')).json()
    assert.equal(first.meta.perPage, 10)
    assert.equal(first.data.length, 10)
    assert.equal(second.data.length, 1)
    assert.ok(!first.data.some((item) => item.id === second.data[0].id))
  } finally {
    rows.splice(-extra.length)
  }
})

for (const role of ['ACTION_MANAGER', 'PROJECT_MANAGER']) {
  test(`${role}: cannot bypass ownership through filters, details, edits or movement writes`, async () => {
    const wrongType = role === 'ACTION_MANAGER' ? 'PROJECT' : 'ACTION'
    const filtered = await request(role, `/activities?type=${wrongType}&search=Activity`)
    assert.deepEqual(filtered.json().data, [])
    for (const url of [
      `/activities/${uuid(102)}`,
      '/activities/slug/activity-102',
      `/activities/${uuid(102)}/movements`,
    ]) {
      assert.equal((await request(role, url)).statusCode, 404)
    }
    for (const [method, url, payload] of [
      ['PATCH', `/activities/${uuid(102)}`, { title: 'Not allowed' }],
      ['PUT', `/activities/${uuid(102)}/location`, { mapX: 10, mapY: 20 }],
      [
        'POST',
        `/activities/${uuid(102)}/movements`,
        {
          name: 'Done',
          description: 'Not allowed',
          quantity: 1,
          movedAt: new Date().toISOString(),
        },
      ],
    ]) {
      assert.ok([403, 404].includes((await request(role, url, method, payload)).statusCode))
    }
    assert.deepEqual((await request(role, `/movements?activityId=${uuid(102)}`)).json().data, [])
    for (const [url, method, payload] of [
      ['/users', 'GET'],
      ['/users/' + uuid(99), 'GET'],
      ['/universities', 'GET'],
      ['/categories', 'POST', { name: 'New category', iconUrl: '/icon.svg' }],
      ['/universities/current', 'PATCH', { name: 'Forbidden' }],
      [
        '/uploads/presign',
        'POST',
        { target: 'category-icon', fileName: 'a.png', contentType: 'image/png' },
      ],
    ])
      assert.equal((await request(role, url, method, payload)).statusCode, 403, url)
  })

  test(`${role}: can create own activity and edit it without changing responsibility`, async () => {
    const type = role === 'ACTION_MANAGER' ? 'ACTION' : 'PROJECT'
    const payload = {
      title: 'New activity',
      type,
      categoryIds: [categoryId],
      ...(type === 'PROJECT' ? { externalUrl: 'https://example.com/project' } : {}),
    }
    const created = await request(role, '/activities', 'POST', payload)
    assert.equal(created.statusCode, 201, created.body)
    assert.deepEqual(savedActivity.responsibles.create, [{ userId: identities[role] }])
    assert.equal(
      (
        await request(role, '/activities', 'POST', {
          ...payload,
          type: type === 'ACTION' ? 'PROJECT' : 'ACTION',
        })
      ).statusCode,
      403,
    )
    const ownId = type === 'ACTION' ? uuid(101) : uuid(103)
    const updated = await request(role, `/activities/${ownId}`, 'PATCH', {
      title: 'Updated activity',
    })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.equal(
      (await request(role, `/activities/${ownId}`, 'PATCH', { responsibleIds: [] })).statusCode,
      403,
    )
    assert.equal(
      (await request(role, '/activities', 'POST', { ...payload, responsibleIds: [uuid(99)] }))
        .statusCode,
      403,
    )
  })
}

test('action manager can record a movement for an assigned action', async () => {
  const result = await request('ACTION_MANAGER', `/activities/${uuid(101)}/movements`, 'POST', {
    name: 'Done',
    description: 'Collection completed',
    quantity: 3,
    movedAt: new Date().toISOString(),
  })
  assert.equal(result.statusCode, 201, result.body)
  assert.equal(result.json().activityId, uuid(101))
})

for (const [role, activityNumber] of [
  ['UNIVERSITY_ADMIN', 101],
  ['ACTION_MANAGER', 101],
  ['PROJECT_MANAGER', 103],
]) {
  test(`${role}: clearing a location persists both coordinates and the label`, async () => {
    const row = rows.find((item) => item.id === uuid(activityNumber))
    const previous = { mapX: row.mapX, mapY: row.mapY, locationLabel: row.locationLabel }
    row.locationLabel = 'Old reference'
    try {
      const removed = await request(role, `/activities/${row.id}/location`, 'PUT', {
        mapX: null,
        mapY: null,
      })
      assert.equal(removed.statusCode, 200, removed.body)
      assert.deepEqual(savedActivity, { mapX: null, mapY: null, locationLabel: null })
      const reloaded = await request(role, `/activities/${row.id}`)
      assert.equal(reloaded.json().mapX, null)
      assert.equal(reloaded.json().mapY, null)
      assert.equal(reloaded.json().locationLabel, null)
      const map = await request(role, '/activities/map')
      assert.equal(
        map.json().data.some((item) => item.id === row.id),
        false,
      )
    } finally {
      Object.assign(row, previous)
    }
  })
}

test('location rejects partial removal and preserves numeric coordinates including zero', async () => {
  const row = rows[0]
  const previous = { mapX: row.mapX, mapY: row.mapY, locationLabel: row.locationLabel }
  try {
    for (const payload of [
      { mapX: null, mapY: 20 },
      { mapX: 20, mapY: null },
      { mapX: 101, mapY: 20 },
    ]) {
      assert.equal(
        (await request('ACTION_MANAGER', `/activities/${row.id}/location`, 'PUT', payload))
          .statusCode,
        422,
      )
    }
    const saved = await request('ACTION_MANAGER', `/activities/${row.id}/location`, 'PUT', {
      mapX: 0,
      mapY: 100,
      locationLabel: 'Edge',
    })
    assert.equal(saved.statusCode, 200, saved.body)
    assert.equal(saved.json().mapX, 0)
    assert.equal(saved.json().mapY, 100)
    const removed = await request('ACTION_MANAGER', `/activities/${row.id}/location`, 'PUT', {
      mapX: null,
      mapY: null,
      locationLabel: 'Stale label',
    })
    assert.equal(removed.json().locationLabel, null)
  } finally {
    Object.assign(row, previous)
  }
})

test(
  'manager websocket rejects unrelated activity subscriptions and strips shared notices',
  { timeout: 3000 },
  async () => {
    const token = app.jwt.sign({
      sub: identities.ACTION_MANAGER,
      role: 'ACTION_MANAGER',
      universityId,
    })
    let resolveConnected
    const connected = new Promise((resolve) => {
      resolveConnected = resolve
    })
    const socket = await app.injectWS(
      `/ws?token=${token}&universityId=${universityId}&activityId=${uuid(102)}`,
      {},
      {
        onInit: (ws) =>
          ws.on('message', (raw) => {
            const message = JSON.parse(raw.toString())
            if (message.event === 'connected') resolveConnected(message)
          }),
      },
    )
    try {
      const connection = await connected
      assert.deepEqual(connection.channels, [`managed-university:${universityId}`])
      const notice = once(socket, 'message')
      publish({
        event: 'activity.updated',
        universityId,
        activityId: uuid(102),
        payload: { private: 'another activity' },
      })
      const [raw] = await notice
      const message = JSON.parse(raw.toString())
      assert.equal(message.event, 'activity.updated')
      assert.equal(message.activityId, undefined)
      assert.equal(message.payload, undefined)
    } finally {
      socket.terminate()
    }
  },
)
