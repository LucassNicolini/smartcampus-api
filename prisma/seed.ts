import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import {
  seedMetricTemplates,
  seedPassword,
  seedSdgCategories,
  seedUniversity,
  seedUsers,
} from './seed-data.js'

const prisma = new PrismaClient()

async function seedCategories(): Promise<number> {
  for (const category of seedSdgCategories) {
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

    if (existing) {
      await prisma.category.update({ where: { id: existing.id }, data })
    } else {
      await prisma.category.create({ data: { ...data, universityId: null } })
    }
  }

  return seedSdgCategories.length
}

async function seedInstitution() {
  const existing = await prisma.university.findUnique({ where: { slug: seedUniversity.slug } })

  const identity = {
    name: seedUniversity.name,
    logoUrl: seedUniversity.logoUrl,
    acronym: seedUniversity.acronym,
    city: seedUniversity.city,
    state: seedUniversity.state,
    country: seedUniversity.country,
    timezone: seedUniversity.timezone,
    primaryColor: seedUniversity.primaryColor,
    contactEmail: seedUniversity.contactEmail,
    websiteUrl: seedUniversity.websiteUrl,
  }

  if (!existing) {
    return prisma.university.create({
      data: {
        ...identity,
        slug: seedUniversity.slug,
        mapImageUrl: seedUniversity.mapImageUrl,
        mapImageWidth: seedUniversity.mapImageWidth,
        mapImageHeight: seedUniversity.mapImageHeight,
        mapDescription: seedUniversity.mapDescription,
      },
    })
  }

  return prisma.university.update({
    where: { id: existing.id },
    data: {
      ...identity,
      mapImageUrl: existing.mapImageUrl ?? seedUniversity.mapImageUrl,
      mapImageWidth: existing.mapImageWidth ?? seedUniversity.mapImageWidth,
      mapImageHeight: existing.mapImageHeight ?? seedUniversity.mapImageHeight,
      mapDescription: existing.mapDescription ?? seedUniversity.mapDescription,
    },
  })
}

async function seedTeam(universityId: string): Promise<void> {
  const passwordHash = await bcrypt.hash(seedPassword, 10)

  for (const user of seedUsers) {
    await prisma.user.upsert({
      where: { email: user.email.toLowerCase() },
      update: {
        universityId,
        name: user.name,
        role: user.role,
        jobTitle: user.jobTitle,
        isActive: true,
        passwordHash,
      },
      create: {
        universityId,
        slug: user.slug,
        name: user.name,
        email: user.email.toLowerCase(),
        role: user.role,
        jobTitle: user.jobTitle,
        passwordHash,
      },
    })
  }
}

async function main(): Promise<void> {
  const categories = await seedCategories()
  const university = await seedInstitution()

  const templates = await prisma.metricTemplate.createMany({
    data: seedMetricTemplates.map((template) => ({ ...template, universityId: university.id })),
    skipDuplicates: true,
  })

  await seedTeam(university.id)

  console.info('')
  console.info(`Universidade: ${university.name} (${university.slug})`)
  console.info(`Fuso: ${university.timezone}`)
  console.info(`Categorias ODS disponíveis: ${categories}`)
  console.info(`Tipos de medição criados agora: ${templates.count}`)
  console.info('')
  console.info('Usuários para login (mesma senha para os três):')

  for (const user of seedUsers) {
    console.info(`  ${user.role.padEnd(17)} ${user.email}`)
  }

  console.info(`  senha             ${seedPassword}`)
  console.info('')
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (error) => {
    console.error(error)
    await prisma.$disconnect()
    process.exit(1)
  })
