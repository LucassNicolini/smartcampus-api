import { z } from 'zod'

export const userRoleSchema = z
  .enum(['SUPER_ADMIN', 'UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER'])
  .describe('Perfil de acesso do usuário')

export const activityKindSchema = z
  .enum(['PROJECT', 'ACTION'])
  .describe('PROJECT aponta para um link externo, ACTION recebe movimentações lançadas pela equipe')

export const activityStatusSchema = z
  .enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED'])
  .describe('Situação da atividade')

const dateTime = z.date().describe('Data e hora em ISO 8601')
const nullableDateTime = z.date().nullable()

export const universitySchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string().describe('Identificador público usado nas rotas públicas'),
    name: z.string(),
    acronym: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    timezone: z.string(),
    contactEmail: z.string().nullable(),
    logoUrl: z.string().nullable(),
    mapImageUrl: z.string().nullable().describe('Imagem do mapa do campus'),
    mapDescription: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: dateTime,
    updatedAt: dateTime,
  })
  .describe('Universidade (tenant) da plataforma')

export const universityWithCountsSchema = universitySchema.extend({
  _count: z.object({
    activities: z.number().int(),
    users: z.number().int(),
    categories: z.number().int(),
  }),
})

export const userSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    email: z.string(),
    role: userRoleSchema,
    isActive: z.boolean(),
    lastLoginAt: nullableDateTime,
    universityId: z.string().uuid().nullable(),
    createdAt: dateTime,
    updatedAt: dateTime,
    _count: z.object({
      responsibleFor: z.number().int().describe('Atividades sob responsabilidade do usuário'),
    }),
  })
  .describe('Usuário vinculado a uma universidade')

export const categorySchema = z
  .object({
    id: z.string().uuid(),
    universityId: z
      .string()
      .uuid()
      .nullable()
      .describe('Nulo nas 17 categorias padrão (ODS) do sistema'),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    colorHex: z.string(),
    iconUrl: z.string().nullable().describe('Imagem vetorial da categoria'),
    sdgNumber: z.number().int().nullable().describe('Número do ODS, quando for categoria padrão'),
    isSystem: z.boolean(),
    isActive: z.boolean(),
    createdAt: dateTime,
    updatedAt: dateTime,
    _count: z.object({ activities: z.number().int() }),
  })
  .describe('Categoria de atividade (ODS padrão ou categoria própria da universidade)')

export const categoryChipSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    colorHex: z.string(),
    iconUrl: z.string().nullable(),
    sdgNumber: z.number().int().nullable(),
    isSystem: z.boolean(),
  })
  .describe('Categoria em formato reduzido')

export const categoryMiniSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    colorHex: z.string(),
    iconUrl: z.string().nullable(),
  })
  .describe('Categoria em formato mínimo, usada em listagens e no mapa')

export const publicCategorySchema = categoryChipSchema
  .extend({
    total: z
      .number()
      .int()
      .describe(
        'Atividades públicas da universidade nesta categoria (do tipo filtrado, quando informado)',
      ),
  })
  .describe('Categoria disponível para filtrar o mapa público')

const activityBaseSchema = z.object({
  id: z.string().uuid(),
  universityId: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  description: z.string().nullable(),
  kind: activityKindSchema,
  status: activityStatusSchema,
  locationLabel: z.string().nullable(),
  mapX: z.number().nullable().describe('Posição horizontal do pin, em % da imagem do mapa'),
  mapY: z.number().nullable().describe('Posição vertical do pin, em % da imagem do mapa'),
  startDate: nullableDateTime,
  endDate: nullableDateTime,
  isPublic: z.boolean(),
  externalUrl: z.string().nullable().describe('Link externo do projeto; sempre nulo em ações'),
  createdById: z.string().uuid().nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
})

export const activityDetailSchema = activityBaseSchema
  .extend({
    categories: z.array(categoryChipSchema),
    responsibles: z
      .array(
        z.object({
          id: z.string().uuid(),
          name: z.string(),
          email: z.string(),
        }),
      )
      .describe('Usuários responsáveis pela atividade'),
    university: z.object({
      id: z.string().uuid(),
      slug: z.string(),
      name: z.string(),
      mapImageUrl: z.string().nullable(),
    }),
    _count: z.object({ movements: z.number().int() }),
    movementsTotal: z.number().describe('Soma das quantidades movimentadas (0 em projetos)'),
  })
  .describe('Atividade com categorias, responsáveis e total movimentado')

export const activitySummarySchema = activityBaseSchema
  .extend({
    categories: z.array(categoryMiniSchema),
    _count: z.object({ movements: z.number().int() }),
    movementsTotal: z.number().describe('Soma das quantidades movimentadas (0 em projetos)'),
  })
  .describe('Atividade em formato resumido')

export const activityMapItemSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    kind: activityKindSchema,
    status: activityStatusSchema,
    externalUrl: z.string().nullable(),
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    locationLabel: z.string().nullable(),
    categories: z.array(categoryMiniSchema),
  })
  .describe('Atividade posicionada no mapa do campus')

export const movementSchema = z
  .object({
    id: z.string().uuid(),
    activityId: z.string().uuid(),
    name: z.string(),
    description: z.string(),
    quantity: z.number(),
    movedAt: dateTime.describe('Data em que a ação foi realizada'),
    createdById: z.string().uuid().nullable(),
    createdAt: dateTime,
    createdBy: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  })
  .describe('Movimentação lançada em uma ação')

export const movementSeriesSchema = z
  .array(
    z.object({
      bucket: z.string().describe('Dia (início do dia em UTC)'),
      count: z.number().int().describe('Movimentações lançadas no dia'),
      quantity: z.number().describe('Soma das quantidades do dia'),
    }),
  )
  .describe('Série diária das movimentações da ação, usada nos gráficos')

export const movementWithActivitySchema = movementSchema
  .extend({
    activity: z.object({ id: z.string().uuid(), slug: z.string(), title: z.string() }),
  })
  .describe('Movimentação com a ação a que pertence')

export const dashboardOverviewSchema = z
  .object({
    period: z.object({ days: z.number().int(), since: z.string() }),
    totals: z.object({
      activities: z.number().int(),
      projects: z.number().int(),
      actions: z.number().int(),
      pinnedOnMap: z.number().int(),
      users: z.number().int(),
      customCategories: z.number().int(),
      movements: z.number().int(),
      movementsInPeriod: z.number().int(),
    }),
    byStatus: z.array(z.object({ status: activityStatusSchema, total: z.number().int() })),
    byKind: z.array(z.object({ kind: activityKindSchema, total: z.number().int() })),
    topCategories: z.array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        slug: z.string(),
        colorHex: z.string(),
        iconUrl: z.string().nullable(),
        sdgNumber: z.number().int().nullable(),
        total: z.number().int(),
      }),
    ),
    movementsSeries: z.array(
      z.object({
        bucket: z.string(),
        total: z.number().int().describe('Movimentações lançadas no dia'),
        quantity: z.number().describe('Soma das quantidades do dia'),
      }),
    ),
    recentActivities: z.array(activitySummarySchema),
    recentMovements: z.array(movementWithActivitySchema),
  })
  .describe('Indicadores consolidados da universidade')

export const publicUniversitySchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    acronym: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    logoUrl: z.string().nullable(),
    mapImageUrl: z.string().nullable(),
    mapDescription: z.string().nullable(),
  })
  .describe('Dados públicos da universidade e do mapa do campus')

export const publicUniversityListItemSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    acronym: z.string().nullable(),
    logoUrl: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    _count: z.object({ activities: z.number().int() }),
  })
  .describe('Universidade ativa na plataforma')

export const publicActivityListItemSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    kind: activityKindSchema,
    status: activityStatusSchema,
    locationLabel: z.string().nullable(),
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    startDate: nullableDateTime,
    endDate: nullableDateTime,
    externalUrl: z.string().nullable(),
    categories: z.array(categoryChipSchema),
    _count: z.object({ movements: z.number().int() }),
    movementsTotal: z.number(),
  })
  .describe('Atividade pública exibida no mapa')

export const publicActivityDetailSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    description: z.string().nullable(),
    kind: activityKindSchema,
    status: activityStatusSchema,
    locationLabel: z.string().nullable(),
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    startDate: nullableDateTime,
    endDate: nullableDateTime,
    externalUrl: z.string().nullable(),
    createdAt: dateTime,
    updatedAt: dateTime,
    responsibles: z.array(
      z.object({
        name: z.string(),
      }),
    ),
    categories: z.array(categoryChipSchema),
    _count: z.object({ movements: z.number().int() }),
    movementsTotal: z.number(),
  })
  .describe('Detalhe público de uma atividade')

export const publicMovementSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string(),
    quantity: z.number(),
    movedAt: dateTime,
  })
  .describe('Movimentação pública de uma ação')

export const sessionUserSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    email: z.string(),
    role: userRoleSchema,
  })
  .describe('Usuário autenticado')

export const sessionUniversitySchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    logoUrl: z.string().nullable(),
    timezone: z.string().describe('Fuso usado para calcular a expiração do token'),
  })
  .nullable()
  .describe('Universidade da sessão')

export const loginResponseSchema = z
  .object({
    token: z.string().describe('JWT usado no header Authorization: Bearer <token>'),
    expiresAt: dateTime.describe(
      'Momento em que o token expira: a meia-noite seguinte no fuso da universidade',
    ),
    user: sessionUserSchema,
    university: sessionUniversitySchema,
  })
  .describe('Sessão criada')

export const profileResponseSchema = z
  .object({
    user: z.object({
      id: z.string().uuid(),
      slug: z.string(),
      name: z.string(),
      email: z.string(),
      role: userRoleSchema,
      lastLoginAt: nullableDateTime,
      university: z
        .object({
          id: z.string().uuid(),
          slug: z.string(),
          name: z.string(),
          acronym: z.string().nullable(),
          logoUrl: z.string().nullable(),
          mapImageUrl: z.string().nullable(),
        })
        .nullable(),
    }),
    university: z
      .object({
        id: z.string().uuid(),
        slug: z.string(),
        name: z.string(),
        acronym: z.string().nullable(),
        logoUrl: z.string().nullable(),
        mapImageUrl: z.string().nullable(),
      })
      .nullable(),
  })
  .describe('Perfil da sessão atual')

export const healthResponseSchema = z
  .object({
    status: z.literal('ok'),
    uptime: z.number().describe('Tempo de vida do processo em segundos'),
    realtimeConnections: z.number().int().describe('Conexões WebSocket ativas'),
    at: z.string(),
  })
  .describe('Estado da API e do banco de dados')

export const uploadConfigSchema = z
  .object({
    storage: z
      .enum(['r2', 'local'])
      .describe('r2 quando o bucket está configurado, local caso contrário'),
    enabled: z.boolean().describe('Indica se as credenciais do bucket R2 estão configuradas'),
    bucket: z.string().nullable(),
    publicUrl: z.string().nullable(),
    maxSize: z.number().int().describe('Tamanho máximo aceito em bytes'),
  })
  .describe('Configuração do armazenamento de imagens')

export const uploadedFileSchema = z
  .object({
    key: z.string().describe('Caminho do arquivo no bucket ou na pasta local'),
    publicUrl: z.string().describe('URL para gravar no cadastro e exibir no front'),
    storage: z.enum(['r2', 'local']).describe('Onde o arquivo foi guardado'),
    contentType: z.string(),
    size: z.number().int().describe('Tamanho em bytes'),
  })
  .describe('Imagem enviada')

export const presignedUploadSchema = z
  .object({
    uploadUrl: z.string().describe('URL para enviar o arquivo com PUT direto ao bucket'),
    key: z.string().describe('Caminho do objeto dentro do bucket'),
    publicUrl: z.string().describe('URL pública final, a ser salva no cadastro'),
    expiresIn: z.number().int().describe('Validade da URL em segundos'),
  })
  .describe('URL pré-assinada de upload')
