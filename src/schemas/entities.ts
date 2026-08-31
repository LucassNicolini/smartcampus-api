import { z } from 'zod'

export const userRoleSchema = z
  .enum(['SUPER_ADMIN', 'UNIVERSITY_ADMIN', 'EDITOR', 'VIEWER'])
  .describe('Perfil de acesso do usuário')

export const activityKindSchema = z
  .enum(['PROJECT', 'ACTION'])
  .describe('PROJECT recebe registros contínuos, ACTION registra um acontecimento pontual')

export const activityStatusSchema = z
  .enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED'])
  .describe('Situação da atividade')

export const metricValueTypeSchema = z
  .enum(['NUMBER', 'INTEGER', 'BOOLEAN', 'TEXT'])
  .describe('Tipo do valor aceito pela medição')

export const metricAggregationSchema = z
  .enum(['SUM', 'AVG', 'MIN', 'MAX', 'LAST', 'COUNT'])
  .describe('Como os registros da medição são consolidados no dashboard')

export const metricChartTypeSchema = z
  .enum(['LINE', 'BAR', 'AREA'])
  .describe('Tipo de gráfico sugerido para a medição')

export const recordSourceSchema = z
  .enum(['MANUAL', 'DEVICE', 'IMPORT'])
  .describe('Origem do registro')

export const granularitySchema = z
  .enum(['hour', 'day', 'week', 'month'])
  .describe('Agrupamento das séries temporais')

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
    country: z.string(),
    timezone: z.string(),
    websiteUrl: z.string().nullable(),
    contactEmail: z.string().nullable(),
    logoUrl: z.string().nullable(),
    primaryColor: z.string().describe('Cor institucional em hexadecimal'),
    mapImageUrl: z.string().nullable().describe('Imagem do mapa do campus'),
    mapImageWidth: z.number().int().nullable(),
    mapImageHeight: z.number().int().nullable(),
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
    jobTitle: z.string().nullable(),
    avatarUrl: z.string().nullable(),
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
    position: z.number().int(),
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
    total: z.number().int().describe('Atividades públicas da universidade nesta categoria'),
  })
  .describe('Categoria disponível para filtrar o mapa público')

export const metricTemplateSchema = z
  .object({
    id: z.string().uuid(),
    universityId: z.string().uuid(),
    slug: z.string().describe('Chave sugerida para a medição nas atividades'),
    name: z.string(),
    description: z.string().nullable(),
    unit: z.string().nullable(),
    valueType: metricValueTypeSchema,
    aggregation: metricAggregationSchema,
    chartType: metricChartTypeSchema,
    colorHex: z.string(),
    isActive: z.boolean(),
    createdAt: dateTime,
    updatedAt: dateTime,
  })
  .describe('Tipo de medição do catálogo da universidade')

export const metricTemplateWithCountSchema = metricTemplateSchema.extend({
  _count: z.object({ metrics: z.number().int().describe('Atividades que usam este tipo') }),
})

export const activityMetricSchema = z
  .object({
    id: z.string().uuid(),
    activityId: z.string().uuid(),
    templateId: z.string().uuid().nullable(),
    key: z.string().describe('Chave usada pelos dispositivos ao enviar registros'),
    label: z.string(),
    description: z.string().nullable(),
    unit: z.string().nullable(),
    valueType: metricValueTypeSchema,
    aggregation: metricAggregationSchema,
    chartType: metricChartTypeSchema,
    colorHex: z.string(),
    targetValue: z.number().nullable().describe('Meta exibida nos gráficos'),
    isRequired: z.boolean(),
    position: z.number().int(),
    createdAt: dateTime,
    updatedAt: dateTime,
  })
  .describe('Medição configurada em uma atividade')

export const activityMetricWithCountSchema = activityMetricSchema.extend({
  _count: z.object({ records: z.number().int() }),
})

const activityBaseSchema = z.object({
  id: z.string().uuid(),
  universityId: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  description: z.string().nullable(),
  kind: activityKindSchema,
  status: activityStatusSchema,
  coverImageUrl: z.string().nullable(),
  locationLabel: z.string().nullable(),
  mapX: z.number().nullable().describe('Posição horizontal do pin, em % da imagem do mapa'),
  mapY: z.number().nullable().describe('Posição vertical do pin, em % da imagem do mapa'),
  startDate: nullableDateTime,
  endDate: nullableDateTime,
  isPublic: z.boolean(),
  createdById: z.string().uuid().nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
})

export const activityDetailSchema = activityBaseSchema
  .extend({
    categories: z.array(categoryChipSchema),
    metrics: z.array(activityMetricWithCountSchema),
    responsibles: z
      .array(
        z.object({
          id: z.string().uuid(),
          name: z.string(),
          email: z.string(),
          jobTitle: z.string().nullable(),
          avatarUrl: z.string().nullable(),
        }),
      )
      .describe('Usuários responsáveis pela atividade'),
    university: z.object({
      id: z.string().uuid(),
      slug: z.string(),
      name: z.string(),
      mapImageUrl: z.string().nullable(),
    }),
    _count: z.object({ records: z.number().int() }),
  })
  .describe('Atividade com categorias, medições e responsáveis')

export const activitySummarySchema = activityBaseSchema
  .extend({
    categories: z.array(categoryMiniSchema),
    _count: z.object({ records: z.number().int() }),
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
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    locationLabel: z.string().nullable(),
    categories: z.array(categoryMiniSchema),
  })
  .describe('Atividade posicionada no mapa do campus')

const recordBaseSchema = z.object({
  id: z.string().uuid(),
  activityId: z.string().uuid(),
  metricId: z.string().uuid(),
  numericValue: z.number().nullable(),
  textValue: z.string().nullable(),
  boolValue: z.boolean().nullable(),
  recordedAt: dateTime,
  source: recordSourceSchema,
  note: z.string().nullable(),
  metadata: z.unknown().nullable(),
  createdById: z.string().uuid().nullable(),
  createdAt: dateTime,
})

export const activityRecordSchema = recordBaseSchema.describe('Registro de uma medição')

export const activityRecordListItemSchema = recordBaseSchema
  .extend({
    metric: z.object({
      id: z.string().uuid(),
      key: z.string(),
      label: z.string(),
      unit: z.string().nullable(),
      valueType: metricValueTypeSchema,
    }),
    activity: z.object({ id: z.string().uuid(), slug: z.string(), title: z.string() }),
    createdBy: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  })
  .describe('Registro com a medição, a atividade e o autor')

export const activityRecordCreatedSchema = recordBaseSchema
  .extend({
    metric: z.object({
      id: z.string().uuid(),
      key: z.string(),
      label: z.string(),
      unit: z.string().nullable(),
    }),
  })
  .describe('Registro criado')

export const metricSummarySchema = z
  .object({
    metricId: z.string().uuid(),
    key: z.string(),
    label: z.string(),
    unit: z.string().nullable(),
    valueType: z.string(),
    aggregation: z.string(),
    chartType: z.string(),
    colorHex: z.string(),
    targetValue: z.number().nullable(),
    total: z.number().describe('Soma de todos os valores do período'),
    average: z.number().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    last: z.number().nullable().describe('Último valor recebido'),
    count: z.number().int().describe('Quantidade de registros no período'),
    firstRecordAt: z.string().nullable(),
    lastRecordAt: z.string().nullable(),
    highlight: z
      .number()
      .nullable()
      .describe('Valor consolidado conforme a agregação configurada na medição'),
    series: z.array(
      z.object({
        bucket: z.string().describe('Início do intervalo agrupado'),
        value: z.number(),
        count: z.number().int(),
      }),
    ),
  })
  .describe('Consolidação de uma medição para os gráficos')

export const activityDashboardSchema = z
  .object({
    activityId: z.string().uuid(),
    granularity: granularitySchema,
    from: z.string().nullable(),
    to: z.string().nullable(),
    totals: z.object({
      records: z.number().int(),
      metrics: z.number().int(),
      lastRecordAt: z.string().nullable(),
    }),
    metrics: z.array(metricSummarySchema),
  })
  .describe('Dados agregados de uma atividade, prontos para os gráficos')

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
      records: z.number().int(),
      recordsInPeriod: z.number().int(),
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
    recordsSeries: z.array(z.object({ bucket: z.string(), total: z.number().int() })),
    recentActivities: z.array(activitySummarySchema),
    recentRecords: z.array(
      recordBaseSchema.extend({
        metric: z.object({ key: z.string(), label: z.string(), unit: z.string().nullable() }),
        activity: z.object({ id: z.string().uuid(), slug: z.string(), title: z.string() }),
      }),
    ),
  })
  .describe('Indicadores consolidados da universidade')

export const ingestTokenSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string(),
    prefix: z.string().describe('Prefixo público do token, usado para localizá-lo'),
    activityId: z.string().uuid().nullable(),
    lastUsedAt: nullableDateTime,
    revokedAt: nullableDateTime,
    createdAt: dateTime,
    activity: z
      .object({ id: z.string().uuid(), slug: z.string(), title: z.string() })
      .nullable()
      .describe('Atividade à qual o token está restrito'),
  })
  .describe('Token usado por dispositivos IoT')

export const ingestTokenCreatedSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string(),
    prefix: z.string(),
    activityId: z.string().uuid().nullable(),
    createdAt: dateTime,
    token: z
      .string()
      .describe('Token completo no formato sc_<prefixo>_<segredo>, exibido apenas nesta resposta'),
  })
  .describe('Token criado')

export const publicUniversitySchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    acronym: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().nullable(),
    country: z.string(),
    logoUrl: z.string().nullable(),
    primaryColor: z.string(),
    mapImageUrl: z.string().nullable(),
    mapImageWidth: z.number().int().nullable(),
    mapImageHeight: z.number().int().nullable(),
    mapDescription: z.string().nullable(),
    websiteUrl: z.string().nullable(),
  })
  .describe('Dados públicos da universidade e do mapa do campus')

export const publicUniversityListItemSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    acronym: z.string().nullable(),
    logoUrl: z.string().nullable(),
    primaryColor: z.string(),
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
    coverImageUrl: z.string().nullable(),
    locationLabel: z.string().nullable(),
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    startDate: nullableDateTime,
    endDate: nullableDateTime,
    categories: z.array(categoryChipSchema),
    metrics: z.array(
      z.object({
        id: z.string().uuid(),
        key: z.string(),
        label: z.string(),
        unit: z.string().nullable(),
        colorHex: z.string(),
      }),
    ),
    _count: z.object({ records: z.number().int() }),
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
    coverImageUrl: z.string().nullable(),
    locationLabel: z.string().nullable(),
    mapX: z.number().nullable(),
    mapY: z.number().nullable(),
    startDate: nullableDateTime,
    endDate: nullableDateTime,
    createdAt: dateTime,
    updatedAt: dateTime,
    responsibles: z.array(
      z.object({
        name: z.string(),
        jobTitle: z.string().nullable(),
        avatarUrl: z.string().nullable(),
      }),
    ),
    categories: z.array(categoryChipSchema),
    metrics: z.array(
      z.object({
        id: z.string().uuid(),
        key: z.string(),
        label: z.string(),
        description: z.string().nullable(),
        unit: z.string().nullable(),
        valueType: metricValueTypeSchema,
        aggregation: metricAggregationSchema,
        chartType: metricChartTypeSchema,
        colorHex: z.string(),
        targetValue: z.number().nullable(),
      }),
    ),
    _count: z.object({ records: z.number().int() }),
  })
  .describe('Detalhe público de uma atividade')

export const publicActivityRecordSchema = z
  .object({
    id: z.string().uuid(),
    numericValue: z.number().nullable(),
    textValue: z.string().nullable(),
    boolValue: z.boolean().nullable(),
    recordedAt: dateTime,
    source: recordSourceSchema,
    note: z.string().nullable(),
    metric: z.object({
      id: z.string().uuid(),
      key: z.string(),
      label: z.string(),
      unit: z.string().nullable(),
      colorHex: z.string(),
    }),
  })
  .describe('Registro público de uma atividade')

export const sessionUserSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    email: z.string(),
    role: userRoleSchema,
    avatarUrl: z.string().nullable(),
    jobTitle: z.string().nullable(),
  })
  .describe('Usuário autenticado')

export const sessionUniversitySchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    primaryColor: z.string(),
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
      jobTitle: z.string().nullable(),
      avatarUrl: z.string().nullable(),
      lastLoginAt: nullableDateTime,
      university: z
        .object({
          id: z.string().uuid(),
          slug: z.string(),
          name: z.string(),
          acronym: z.string().nullable(),
          primaryColor: z.string(),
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
        primaryColor: z.string(),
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
    enabled: z.boolean().describe('Indica se as credenciais do bucket R2 estão configuradas'),
    bucket: z.string().nullable(),
    publicUrl: z.string().nullable(),
    maxSize: z.number().int().describe('Tamanho máximo aceito em bytes'),
  })
  .describe('Configuração do armazenamento de imagens')

export const presignedUploadSchema = z
  .object({
    uploadUrl: z.string().describe('URL para enviar o arquivo com PUT direto ao bucket'),
    key: z.string().describe('Caminho do objeto dentro do bucket'),
    publicUrl: z.string().describe('URL pública final, a ser salva no cadastro'),
    expiresIn: z.number().int().describe('Validade da URL em segundos'),
  })
  .describe('URL pré-assinada de upload')
