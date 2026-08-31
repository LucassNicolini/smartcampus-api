import type { UserRole } from '@prisma/client'
import { sdgCategories } from '../src/modules/categories/sdg.js'
import { defaultMetricTemplates } from '../src/modules/metrics/default-templates.js'

export const seedPassword = 'smart@123456'

export const seedUniversity = {
  slug: 'smart-campus',
  name: 'Universidade Smart Campus',
  acronym: 'USC',
  city: 'Florianópolis',
  state: 'SC',
  country: 'Brasil',
  timezone: 'America/Sao_Paulo',
  primaryColor: '#0f766e',
  logoUrl: '/brand/smart-campus-logo.svg',
  contactEmail: 'sustentabilidade@smart-campus.edu.br',
  websiteUrl: 'https://www.smart-campus.edu.br',
  mapImageUrl: '/campus-map.svg',
  mapImageWidth: 1600,
  mapImageHeight: 1000,
  mapDescription: 'Mapa do campus sede com blocos acadêmicos, laboratórios e áreas verdes',
}

export type SeedUser = {
  slug: string
  name: string
  email: string
  role: UserRole
}

export const seedUsers: SeedUser[] = [
  {
    slug: 'administrador',
    name: 'Marina Souza',
    email: 'admin@smartcampus.dev',
    role: 'UNIVERSITY_ADMIN',
  },
  {
    slug: 'gestao-de-projetos',
    name: 'Rafael Lima',
    email: 'projetos@smartcampus.dev',
    role: 'PROJECT_MANAGER',
  },
  {
    slug: 'gestao-de-acoes',
    name: 'Beatriz Alves',
    email: 'acoes@smartcampus.dev',
    role: 'ACTION_MANAGER',
  },
]

export const seedSdgCategories = sdgCategories

export const seedMetricTemplates = defaultMetricTemplates
