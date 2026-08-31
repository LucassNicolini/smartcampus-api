import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import bcrypt from 'bcryptjs'
import {
  seedMetricTemplates,
  seedPassword,
  seedSdgCategories,
  seedUniversity,
  seedUsers,
} from './seed-data.js'

const target = resolve(process.argv[2] ?? 'prisma/seed.sql')

function text(value: string | null | undefined): string {
  if (value === null || value === undefined) return 'NULL'
  return `'${value.replace(/'/g, "''")}'`
}

function number(value: number | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : String(value)
}

const passwordHash = await bcrypt.hash(seedPassword, 10)

const categoryRows = seedSdgCategories
  .map((category) =>
    [
      '    (',
      [
        text(category.slug),
        text(`ODS ${category.sdgNumber} - ${category.name}`),
        text(category.description),
        text(category.colorHex),
        text(category.iconUrl),
        number(category.sdgNumber),
      ].join(', '),
      ')',
    ].join(''),
  )
  .join(',\n')

const metricRows = seedMetricTemplates
  .map((template) =>
    [
      '    (',
      [
        text(template.slug),
        text(template.name),
        text(template.description),
        text(template.unit),
        text(template.valueType),
        text(template.aggregation),
        text(template.chartType),
        text(template.colorHex),
      ].join(', '),
      ')',
    ].join(''),
  )
  .join(',\n')

const userRows = seedUsers
  .map((user) =>
    [
      '    (',
      [
        text(user.slug),
        text(user.name),
        text(user.email.toLowerCase()),
        text(passwordHash),
        text(user.role),
        text(user.jobTitle),
      ].join(', '),
      ')',
    ].join(''),
  )
  .join(',\n')

const sql = `-- Smart Campus | seed do banco de dados
--
-- Gerado por: npm run db:seed:sql
-- Fonte dos dados: prisma/seed-data.ts
--
-- Como usar: abra este arquivo no DBeaver (ou psql) conectado ao banco do Smart Campus
-- e execute o script inteiro. O banco precisa estar com as tabelas criadas
-- (npm run prisma:migrate ou npm run db:push).
--
-- Cria: as 17 categorias dos ODS, uma universidade,
-- os ${seedMetricTemplates.length} tipos de medição dela e ${seedUsers.length} usuários (um de cada perfil),
-- todos com a senha ${seedPassword}.
--
-- Pode rodar mais de uma vez: nada é duplicado. A universidade tem os dados
-- institucionais atualizados e a imagem do mapa só é preenchida se ainda estiver vazia.

BEGIN;

-- 1. Categorias padrão do sistema: 17 Objetivos de Desenvolvimento Sustentável.
--    Ficam com "universityId" nulo, ou seja, são compartilhadas por todas as universidades.
INSERT INTO "Category" (
  id, "universityId", slug, name, description, "colorHex", "iconUrl", "sdgNumber",
  "isSystem", "isActive", position, "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), NULL, dados.slug, dados.name, dados.description, dados."colorHex",
  dados."iconUrl", dados."sdgNumber", true, true, dados."sdgNumber", now(), now()
FROM (
  VALUES
${categoryRows}
) AS dados(slug, name, description, "colorHex", "iconUrl", "sdgNumber")
WHERE NOT EXISTS (
  SELECT 1 FROM "Category" atual
  WHERE atual."universityId" IS NULL AND atual.slug = dados.slug
);

-- 2. Universidade dos usuários criados abaixo.
INSERT INTO "University" (
  id, slug, name, acronym, city, state, country, timezone, "primaryColor",
  "logoUrl", "contactEmail", "websiteUrl", "mapImageUrl",
  "mapImageWidth", "mapImageHeight", "mapDescription", "isActive", "createdAt", "updatedAt"
)
VALUES (
  gen_random_uuid(),
  ${text(seedUniversity.slug)},
  ${text(seedUniversity.name)},
  ${text(seedUniversity.acronym)},
  ${text(seedUniversity.city)},
  ${text(seedUniversity.state)},
  ${text(seedUniversity.country)},
  ${text(seedUniversity.timezone)},
  ${text(seedUniversity.primaryColor)},
  ${text(seedUniversity.logoUrl)},
  ${text(seedUniversity.contactEmail)},
  ${text(seedUniversity.websiteUrl)},
  ${text(seedUniversity.mapImageUrl)},
  ${number(seedUniversity.mapImageWidth)},
  ${number(seedUniversity.mapImageHeight)},
  ${text(seedUniversity.mapDescription)},
  true, now(), now()
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  acronym = EXCLUDED.acronym,
  city = EXCLUDED.city,
  state = EXCLUDED.state,
  country = EXCLUDED.country,
  timezone = EXCLUDED.timezone,
  "primaryColor" = EXCLUDED."primaryColor",
  "logoUrl" = COALESCE("University"."logoUrl", EXCLUDED."logoUrl"),
  "contactEmail" = EXCLUDED."contactEmail",
  "websiteUrl" = EXCLUDED."websiteUrl",
  "mapImageUrl" = COALESCE("University"."mapImageUrl", EXCLUDED."mapImageUrl"),
  "mapImageWidth" = COALESCE("University"."mapImageWidth", EXCLUDED."mapImageWidth"),
  "mapImageHeight" = COALESCE("University"."mapImageHeight", EXCLUDED."mapImageHeight"),
  "mapDescription" = COALESCE("University"."mapDescription", EXCLUDED."mapDescription"),
  "isActive" = true,
  "updatedAt" = now();

-- 3. Catálogo de tipos de medição da universidade (chuva, energia, vento, resíduos...).
--    É o que as atividades usam para saber qual tipo de registro estão recebendo.
INSERT INTO "MetricTemplate" (
  id, "universityId", slug, name, description, unit, "valueType", "aggregation",
  "chartType", "colorHex", "isActive", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), universidade.id, dados.slug, dados.name, dados.description, dados.unit,
  dados."valueType"::"MetricValueType", dados.aggregation::"MetricAggregation",
  dados."chartType"::"MetricChartType", dados."colorHex", true, now(), now()
FROM "University" universidade
CROSS JOIN (
  VALUES
${metricRows}
) AS dados(slug, name, description, unit, "valueType", aggregation, "chartType", "colorHex")
WHERE universidade.slug = ${text(seedUniversity.slug)}
ON CONFLICT ("universityId", slug) DO NOTHING;

-- 4. Usuários para entrar no sistema: um administrador, um editor e um visualizador.
--    Senha dos três: ${seedPassword}
--    O hash abaixo é bcrypt; para trocar a senha rode npm run db:seed:sql novamente
--    depois de alterar seedPassword em prisma/seed-data.ts.
INSERT INTO "User" (
  id, "universityId", slug, name, email, "passwordHash", role, "jobTitle",
  "isActive", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), universidade.id, dados.slug, dados.name, dados.email,
  dados."passwordHash", dados.role::"UserRole", dados."jobTitle", true, now(), now()
FROM "University" universidade
CROSS JOIN (
  VALUES
${userRows}
) AS dados(slug, name, email, "passwordHash", role, "jobTitle")
WHERE universidade.slug = ${text(seedUniversity.slug)}
ON CONFLICT (email) DO UPDATE SET
  "universityId" = EXCLUDED."universityId",
  name = EXCLUDED.name,
  role = EXCLUDED.role,
  "jobTitle" = EXCLUDED."jobTitle",
  "passwordHash" = EXCLUDED."passwordHash",
  "isActive" = true,
  "updatedAt" = now();

COMMIT;

-- Conferência do resultado.
SELECT
  universidade.name AS universidade,
  universidade.slug,
  universidade.timezone AS fuso,
  usuario.role AS perfil,
  usuario.email,
  ${text(seedPassword)} AS senha
FROM "University" universidade
JOIN "User" usuario ON usuario."universityId" = universidade.id
WHERE universidade.slug = ${text(seedUniversity.slug)}
ORDER BY usuario.role;
`

await writeFile(target, sql, 'utf8')

process.stdout.write(
  `seed.sql gerado em ${target} (${seedSdgCategories.length} ODS, ${seedMetricTemplates.length} tipos de medição, ${seedUsers.length} usuários)\n`,
)
