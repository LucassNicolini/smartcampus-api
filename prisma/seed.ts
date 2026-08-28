import 'dotenv/config'
import { PrismaClient, type ActivityKind, type ActivityStatus } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { defaultMetricTemplates } from '../src/modules/metrics/default-templates.js'
import { sdgCategories } from '../src/modules/categories/sdg.js'

const prisma = new PrismaClient()

const SEED_ADMIN_EMAIL = process.env.SEED_SUPER_ADMIN_EMAIL ?? 'admin@smartcampus.dev'
const SEED_ADMIN_PASSWORD = process.env.SEED_SUPER_ADMIN_PASSWORD ?? 'admin@123'

let randomState = 42

function nextRandom(): number {
  randomState = (randomState * 1103515245 + 12345) % 2147483648
  return randomState / 2147483648
}

function hash(value: string): Promise<string> {
  return bcrypt.hash(value, 10)
}

function daysAgo(days: number, hour = 9): Date {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - days)
  date.setUTCHours(hour, 0, 0, 0)
  return date
}

async function seedSystemCategories(): Promise<Map<number, string>> {
  const ids = new Map<number, string>()

  for (const category of sdgCategories) {
    const existing = await prisma.category.findFirst({
      where: { universityId: null, slug: category.slug },
    })

    const data = {
      slug: category.slug,
      name: `ODS ${category.sdgNumber} - ${category.name}`,
      description: category.description,
      colorHex: category.colorHex,
      iconUrl: category.iconUrl,
      sdgNumber: category.sdgNumber,
      isSystem: true,
      isActive: true,
      position: category.sdgNumber,
    }

    const saved = existing
      ? await prisma.category.update({ where: { id: existing.id }, data })
      : await prisma.category.create({ data: { ...data, universityId: null } })

    ids.set(category.sdgNumber, saved.id)
  }

  return ids
}

async function seedSuperAdmin(): Promise<void> {
  await prisma.user.upsert({
    where: { email: SEED_ADMIN_EMAIL.toLowerCase() },
    update: {},
    create: {
      slug: 'super-admin',
      name: 'Super Administrador',
      email: SEED_ADMIN_EMAIL.toLowerCase(),
      passwordHash: await hash(SEED_ADMIN_PASSWORD),
      role: 'SUPER_ADMIN',
      jobTitle: 'Plataforma Smart Campus',
    },
  })
}

type ActivitySeed = {
  slug: string
  title: string
  summary: string
  description: string
  kind: ActivityKind
  status: ActivityStatus
  locationLabel: string
  mapX: number
  mapY: number
  startDate: Date
  endDate?: Date
  sdgNumbers: number[]
  customCategorySlugs?: string[]
  metrics: {
    templateSlug: string
    targetValue?: number
    baseValue: number
    variation: number
    days: number
    everyNDays?: number
  }[]
}

async function seedUniversity(input: {
  slug: string
  name: string
  acronym: string
  city: string
  state: string
  primaryColor: string
  mapImageUrl: string
  mapDescription: string
  admin: { name: string; email: string; password: string }
  extraUsers?: { name: string; email: string; role: 'EDITOR' | 'VIEWER'; jobTitle: string }[]
  customCategories?: {
    slug: string
    name: string
    description: string
    colorHex: string
    iconUrl: string
  }[]
  activities: ActivitySeed[]
  systemCategoryIds: Map<number, string>
}): Promise<void> {
  const university = await prisma.university.upsert({
    where: { slug: input.slug },
    update: {
      name: input.name,
      acronym: input.acronym,
      city: input.city,
      state: input.state,
      primaryColor: input.primaryColor,
      mapImageUrl: input.mapImageUrl,
      mapImageWidth: 1600,
      mapImageHeight: 1000,
      mapDescription: input.mapDescription,
    },
    create: {
      slug: input.slug,
      name: input.name,
      acronym: input.acronym,
      city: input.city,
      state: input.state,
      primaryColor: input.primaryColor,
      mapImageUrl: input.mapImageUrl,
      mapImageWidth: 1600,
      mapImageHeight: 1000,
      mapDescription: input.mapDescription,
      contactEmail: `sustentabilidade@${input.slug}.edu.br`,
      websiteUrl: `https://www.${input.slug}.edu.br`,
    },
  })

  await prisma.metricTemplate.createMany({
    data: defaultMetricTemplates.map((template) => ({ ...template, universityId: university.id })),
    skipDuplicates: true,
  })

  const templates = await prisma.metricTemplate.findMany({
    where: { universityId: university.id },
  })
  const templateBySlug = new Map(templates.map((template) => [template.slug, template]))

  await prisma.user.upsert({
    where: { email: input.admin.email.toLowerCase() },
    update: { universityId: university.id },
    create: {
      universityId: university.id,
      slug: 'administrador',
      name: input.admin.name,
      email: input.admin.email.toLowerCase(),
      passwordHash: await hash(input.admin.password),
      role: 'UNIVERSITY_ADMIN',
      jobTitle: 'Coordenação de Sustentabilidade',
    },
  })

  for (const [index, user] of (input.extraUsers ?? []).entries()) {
    await prisma.user.upsert({
      where: { email: user.email.toLowerCase() },
      update: { universityId: university.id },
      create: {
        universityId: university.id,
        slug: `${user.role.toLowerCase()}-${index + 1}`,
        name: user.name,
        email: user.email.toLowerCase(),
        passwordHash: await hash(input.admin.password),
        role: user.role,
        jobTitle: user.jobTitle,
      },
    })
  }

  const responsible = await prisma.user.findFirst({
    where: { universityId: university.id, role: 'UNIVERSITY_ADMIN' },
  })

  const customCategoryIds = new Map<string, string>()

  for (const [index, category] of (input.customCategories ?? []).entries()) {
    const existing = await prisma.category.findFirst({
      where: { universityId: university.id, slug: category.slug },
    })

    const saved = existing
      ? await prisma.category.update({ where: { id: existing.id }, data: category })
      : await prisma.category.create({
          data: {
            ...category,
            universityId: university.id,
            isSystem: false,
            position: 100 + index,
          },
        })

    customCategoryIds.set(category.slug, saved.id)
  }

  for (const activitySeed of input.activities) {
    const existing = await prisma.activity.findFirst({
      where: { universityId: university.id, slug: activitySeed.slug },
    })

    if (existing) {
      await prisma.activity.delete({ where: { id: existing.id } })
    }

    const categoryIds = [
      ...activitySeed.sdgNumbers
        .map((number) => input.systemCategoryIds.get(number))
        .filter((value): value is string => Boolean(value)),
      ...(activitySeed.customCategorySlugs ?? [])
        .map((slug) => customCategoryIds.get(slug))
        .filter((value): value is string => Boolean(value)),
    ]

    const activity = await prisma.activity.create({
      data: {
        universityId: university.id,
        slug: activitySeed.slug,
        title: activitySeed.title,
        summary: activitySeed.summary,
        description: activitySeed.description,
        kind: activitySeed.kind,
        status: activitySeed.status,
        locationLabel: activitySeed.locationLabel,
        mapX: activitySeed.mapX,
        mapY: activitySeed.mapY,
        startDate: activitySeed.startDate,
        endDate: activitySeed.endDate,
        isPublic: true,
        responsibleId: responsible?.id ?? null,
        createdById: responsible?.id ?? null,
        categories: { create: categoryIds.map((categoryId) => ({ categoryId })) },
        metrics: {
          create: activitySeed.metrics.map((metric, index) => {
            const template = templateBySlug.get(metric.templateSlug)

            return {
              templateId: template?.id ?? null,
              key: metric.templateSlug,
              label: template?.name ?? metric.templateSlug,
              description: template?.description ?? null,
              unit: template?.unit ?? null,
              valueType: template?.valueType ?? 'NUMBER',
              aggregation: template?.aggregation ?? 'SUM',
              chartType: template?.chartType ?? 'LINE',
              colorHex: template?.colorHex ?? '#0f766e',
              targetValue: metric.targetValue ?? null,
              position: index,
            }
          }),
        },
      },
      include: { metrics: true },
    })

    const metricByKey = new Map(activity.metrics.map((metric) => [metric.key, metric]))
    const records: {
      activityId: string
      metricId: string
      numericValue: number
      recordedAt: Date
      source: 'MANUAL' | 'DEVICE'
    }[] = []

    for (const metricSeed of activitySeed.metrics) {
      const metric = metricByKey.get(metricSeed.templateSlug)
      if (!metric) continue

      const step = metricSeed.everyNDays ?? 1

      for (let day = metricSeed.days; day >= 0; day -= step) {
        const factor = 1 + (nextRandom() - 0.5) * metricSeed.variation
        const value = Math.max(0, Number((metricSeed.baseValue * factor).toFixed(2)))

        records.push({
          activityId: activity.id,
          metricId: metric.id,
          numericValue: value,
          recordedAt: daysAgo(day, 8 + Math.floor(nextRandom() * 10)),
          source: activitySeed.kind === 'PROJECT' ? 'DEVICE' : 'MANUAL',
        })
      }
    }

    if (records.length > 0) {
      await prisma.activityRecord.createMany({ data: records })
    }
  }
}

async function main(): Promise<void> {
  const systemCategoryIds = await seedSystemCategories()
  await seedSuperAdmin()

  await seedUniversity({
    slug: 'campus-verde',
    name: 'Universidade Estadual Campus Verde',
    acronym: 'UECV',
    city: 'Florianópolis',
    state: 'SC',
    primaryColor: '#0f766e',
    mapImageUrl: '/campus-map.svg',
    mapDescription: 'Mapa do campus sede com blocos acadêmicos, laboratórios e áreas verdes',
    admin: {
      name: 'Marina Souza',
      email: 'admin@campus-verde.edu.br',
      password: 'campus@123',
    },
    extraUsers: [
      {
        name: 'Rafael Lima',
        email: 'editor@campus-verde.edu.br',
        role: 'EDITOR',
        jobTitle: 'Analista de Projetos Ambientais',
      },
      {
        name: 'Beatriz Alves',
        email: 'viewer@campus-verde.edu.br',
        role: 'VIEWER',
        jobTitle: 'Assessoria de Comunicação',
      },
    ],
    customCategories: [
      {
        slug: 'mobilidade-sustentavel',
        name: 'Mobilidade Sustentável',
        description: 'Iniciativas de transporte ativo e eletrificação da frota do campus',
        colorHex: '#0ea5e9',
        iconUrl: '/icons/custom-mobility.svg',
      },
      {
        slug: 'economia-circular',
        name: 'Economia Circular',
        description: 'Reaproveitamento de materiais e redução de resíduos internos',
        colorHex: '#7c3aed',
        iconUrl: '/icons/custom-circular.svg',
      },
    ],
    systemCategoryIds,
    activities: [
      {
        slug: 'captacao-de-chuva-bloco-a',
        title: 'Captação de Água da Chuva no Bloco A',
        summary: 'Sensor IoT que mede o volume de chuva captado pelo telhado do Bloco A',
        description:
          'Projeto de IoT desenvolvido pelo laboratório de automação. Um pluviômetro conectado envia para o Smart Campus o volume de chuva captado a cada evento de precipitação, permitindo calcular a economia de água potável do bloco.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Bloco A - Telhado norte',
        mapX: 24.5,
        mapY: 31.2,
        startDate: daysAgo(150),
        sdgNumbers: [6, 11, 13],
        metrics: [
          { templateSlug: 'rainfall', baseValue: 12, variation: 1.4, days: 90, targetValue: 1200 },
          { templateSlug: 'water-consumption', baseValue: 3.4, variation: 0.8, days: 90 },
        ],
      },
      {
        slug: 'monitoramento-de-energia-do-campus',
        title: 'Monitoramento de Energia do Campus',
        summary: 'Medição do consumo elétrico por bloco e geração solar do estacionamento',
        description:
          'Medidores inteligentes instalados nos quadros de distribuição enviam o consumo diário de energia. A usina fotovoltaica do estacionamento envia a geração, permitindo acompanhar o balanço energético e o CO2 evitado.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Central de energia - Bloco D',
        mapX: 68.4,
        mapY: 46.8,
        startDate: daysAgo(210),
        sdgNumbers: [7, 9, 12, 13],
        metrics: [
          {
            templateSlug: 'electricity-consumption',
            baseValue: 940,
            variation: 0.35,
            days: 90,
            targetValue: 25000,
          },
          { templateSlug: 'energy-generation', baseValue: 610, variation: 0.5, days: 90 },
          { templateSlug: 'co2-avoided', baseValue: 74, variation: 0.4, days: 90 },
        ],
      },
      {
        slug: 'estacao-meteorologica-do-campus',
        title: 'Estação Meteorológica do Campus',
        summary: 'Estação com sensores de vento, temperatura, umidade e chuva',
        description:
          'Estação meteorológica mantida pelo curso de Engenharia Ambiental. Envia leituras a cada hora para o Smart Campus e alimenta os painéis públicos de clima do campus.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Campo experimental - setor leste',
        mapX: 85.2,
        mapY: 22.5,
        startDate: daysAgo(320),
        sdgNumbers: [13, 9, 11],
        metrics: [
          { templateSlug: 'wind-speed', baseValue: 3.6, variation: 1.1, days: 60 },
          { templateSlug: 'temperature', baseValue: 23.4, variation: 0.45, days: 60 },
          { templateSlug: 'air-humidity', baseValue: 72, variation: 0.3, days: 60 },
          { templateSlug: 'rainfall', baseValue: 9.5, variation: 1.6, days: 60, everyNDays: 2 },
        ],
      },
      {
        slug: 'coleta-de-lixo-eletronico-2026',
        title: 'Coleta de Lixo Eletrônico 2026',
        summary: 'Ação de coleta de resíduos eletrônicos realizada no pátio central',
        description:
          'Ação promovida pelo diretório acadêmico em parceria com uma cooperativa de reciclagem. A comunidade entregou equipamentos sem uso e o material foi pesado e encaminhado para descarte responsável.',
        kind: 'ACTION',
        status: 'COMPLETED',
        locationLabel: 'Pátio central',
        mapX: 47.8,
        mapY: 58.4,
        startDate: daysAgo(45),
        endDate: daysAgo(43),
        sdgNumbers: [11, 12],
        customCategorySlugs: ['economia-circular'],
        metrics: [
          {
            templateSlug: 'electronic-waste',
            baseValue: 180,
            variation: 0.6,
            days: 2,
            targetValue: 500,
          },
          { templateSlug: 'participants', baseValue: 64, variation: 0.5, days: 2 },
        ],
      },
      {
        slug: 'horta-comunitaria-universitaria',
        title: 'Horta Comunitária Universitária',
        summary: 'Horta agroecológica cultivada por estudantes e servidores',
        description:
          'A horta ocupa uma área ociosa do campus e abastece o restaurante universitário. Os registros de irrigação, mudas plantadas e participantes são lançados manualmente pela equipe responsável.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Área verde entre os blocos B e C',
        mapX: 35.6,
        mapY: 74.2,
        startDate: daysAgo(120),
        sdgNumbers: [2, 3, 15],
        metrics: [
          {
            templateSlug: 'water-consumption',
            baseValue: 1.8,
            variation: 0.7,
            days: 60,
            everyNDays: 2,
          },
          { templateSlug: 'trees-planted', baseValue: 12, variation: 0.9, days: 60, everyNDays: 5 },
          { templateSlug: 'participants', baseValue: 18, variation: 0.6, days: 60, everyNDays: 5 },
        ],
      },
      {
        slug: 'bicicletario-solar',
        title: 'Bicicletário Solar',
        summary: 'Bicicletário coberto com telhado fotovoltaico e contador de acessos',
        description:
          'Estrutura de apoio à mobilidade ativa com cobertura fotovoltaica que alimenta a iluminação e os pontos de recarga. O contador de acessos e a geração são enviados automaticamente.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Entrada principal - portaria 1',
        mapX: 13.2,
        mapY: 62.5,
        startDate: daysAgo(80),
        sdgNumbers: [7, 11, 13],
        customCategorySlugs: ['mobilidade-sustentavel'],
        metrics: [
          { templateSlug: 'energy-generation', baseValue: 42, variation: 0.5, days: 60 },
          { templateSlug: 'participants', baseValue: 96, variation: 0.35, days: 60 },
        ],
      },
    ],
  })

  await seedUniversity({
    slug: 'itl',
    name: 'Instituto Tecnológico do Litoral',
    acronym: 'ITL',
    city: 'Itajaí',
    state: 'SC',
    primaryColor: '#1d4ed8',
    mapImageUrl: '/campus-map.svg',
    mapDescription: 'Mapa do campus litoral utilizado para localizar os projetos',
    admin: {
      name: 'Carlos Menezes',
      email: 'admin@itl.edu.br',
      password: 'itl@12345',
    },
    systemCategoryIds,
    activities: [
      {
        slug: 'reuso-de-agua-nos-laboratorios',
        title: 'Reúso de Água nos Laboratórios',
        summary: 'Sistema de tratamento e reúso da água utilizada nos laboratórios de química',
        description:
          'O sistema trata a água descartada pelos laboratórios e a devolve para uso em limpeza e irrigação. Os volumes tratados são enviados diariamente pelo controlador do sistema.',
        kind: 'PROJECT',
        status: 'ACTIVE',
        locationLabel: 'Bloco de laboratórios - subsolo',
        mapX: 58.3,
        mapY: 37.9,
        startDate: daysAgo(95),
        sdgNumbers: [6, 9, 12],
        metrics: [
          { templateSlug: 'water-consumption', baseValue: 5.2, variation: 0.6, days: 60 },
          { templateSlug: 'co2-avoided', baseValue: 8.4, variation: 0.5, days: 60 },
        ],
      },
    ],
  })
}

main()
  .then(async () => {
    await prisma.$disconnect()
    console.info('seed finished')
  })
  .catch(async (error) => {
    console.error(error)
    await prisma.$disconnect()
    process.exit(1)
  })
