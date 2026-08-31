-- Smart Campus | seed do banco de dados
--
-- Gerado por: npm run db:seed:sql
-- Fonte dos dados: prisma/seed-data.ts
--
-- Como usar: abra este arquivo no DBeaver (ou psql) conectado ao banco do Smart Campus
-- e execute o script inteiro. O banco precisa estar com as tabelas criadas
-- (npm run prisma:migrate ou npm run db:push).
--
-- Cria: as 17 categorias dos ODS, uma universidade,
-- os 12 tipos de medição dela e 3 usuários (um de cada perfil),
-- todos com a senha smart@123456.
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
    ('sdg-1', 'ODS 1 - Erradicação da Pobreza', 'Acabar com a pobreza em todas as suas formas, em todos os lugares', '#E5243B', '/sdg/sdg-1.svg', 1),
    ('sdg-2', 'ODS 2 - Fome Zero e Agricultura Sustentável', 'Acabar com a fome, alcançar a segurança alimentar e promover a agricultura sustentável', '#DDA63A', '/sdg/sdg-2.svg', 2),
    ('sdg-3', 'ODS 3 - Saúde e Bem-Estar', 'Assegurar uma vida saudável e promover o bem-estar para todos, em todas as idades', '#4C9F38', '/sdg/sdg-3.svg', 3),
    ('sdg-4', 'ODS 4 - Educação de Qualidade', 'Assegurar a educação inclusiva e equitativa de qualidade ao longo da vida', '#C5192D', '/sdg/sdg-4.svg', 4),
    ('sdg-5', 'ODS 5 - Igualdade de Gênero', 'Alcançar a igualdade de gênero e empoderar todas as mulheres e meninas', '#FF3A21', '/sdg/sdg-5.svg', 5),
    ('sdg-6', 'ODS 6 - Água Potável e Saneamento', 'Garantir disponibilidade e manejo sustentável da água e saneamento para todos', '#26BDE2', '/sdg/sdg-6.svg', 6),
    ('sdg-7', 'ODS 7 - Energia Limpa e Acessível', 'Assegurar acesso confiável, sustentável e moderno à energia para todos', '#FCC30B', '/sdg/sdg-7.svg', 7),
    ('sdg-8', 'ODS 8 - Trabalho Decente e Crescimento Econômico', 'Promover o crescimento econômico sustentado, inclusivo e o trabalho decente', '#A21942', '/sdg/sdg-8.svg', 8),
    ('sdg-9', 'ODS 9 - Indústria, Inovação e Infraestrutura', 'Construir infraestruturas resilientes e promover a inovação', '#FD6925', '/sdg/sdg-9.svg', 9),
    ('sdg-10', 'ODS 10 - Redução das Desigualdades', 'Reduzir a desigualdade dentro dos países e entre eles', '#DD1367', '/sdg/sdg-10.svg', 10),
    ('sdg-11', 'ODS 11 - Cidades e Comunidades Sustentáveis', 'Tornar as cidades e os assentamentos humanos inclusivos, seguros e sustentáveis', '#FD9D24', '/sdg/sdg-11.svg', 11),
    ('sdg-12', 'ODS 12 - Consumo e Produção Responsáveis', 'Assegurar padrões de produção e de consumo sustentáveis', '#BF8B2E', '/sdg/sdg-12.svg', 12),
    ('sdg-13', 'ODS 13 - Ação Contra a Mudança Global do Clima', 'Tomar medidas urgentes para combater a mudança climática e seus impactos', '#3F7E44', '/sdg/sdg-13.svg', 13),
    ('sdg-14', 'ODS 14 - Vida na Água', 'Conservar e usar de forma sustentável os oceanos, mares e recursos marinhos', '#0A97D9', '/sdg/sdg-14.svg', 14),
    ('sdg-15', 'ODS 15 - Vida Terrestre', 'Proteger, recuperar e promover o uso sustentável dos ecossistemas terrestres', '#56C02B', '/sdg/sdg-15.svg', 15),
    ('sdg-16', 'ODS 16 - Paz, Justiça e Instituições Eficazes', 'Promover sociedades pacíficas e inclusivas para o desenvolvimento sustentável', '#00689D', '/sdg/sdg-16.svg', 16),
    ('sdg-17', 'ODS 17 - Parcerias e Meios de Implementação', 'Fortalecer os meios de implementação e revitalizar a parceria global', '#19486A', '/sdg/sdg-17.svg', 17)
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
  'smart-campus',
  'Universidade Smart Campus',
  'USC',
  'Florianópolis',
  'SC',
  'Brasil',
  'America/Sao_Paulo',
  '#0f766e',
  '/brand/smart-campus-logo.svg',
  'sustentabilidade@smart-campus.edu.br',
  'https://www.smart-campus.edu.br',
  '/campus-map.svg',
  1600,
  1000,
  'Mapa do campus sede com blocos acadêmicos, laboratórios e áreas verdes',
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
    ('rainfall', 'Rainfall', 'Volume of rain collected by the sensor', 'mm', 'NUMBER', 'SUM', 'BAR', '#0284c7'),
    ('electricity-consumption', 'Electricity consumption', 'Electric energy consumed in the measured period', 'kWh', 'NUMBER', 'SUM', 'AREA', '#f59e0b'),
    ('energy-generation', 'Energy generation', 'Energy produced by renewable sources', 'kWh', 'NUMBER', 'SUM', 'AREA', '#84cc16'),
    ('wind-speed', 'Wind speed', 'Average wind speed measured by the station', 'm/s', 'NUMBER', 'AVG', 'LINE', '#14b8a6'),
    ('temperature', 'Temperature', 'Ambient temperature', 'C', 'NUMBER', 'AVG', 'LINE', '#ef4444'),
    ('air-humidity', 'Air humidity', 'Relative air humidity', '%', 'NUMBER', 'AVG', 'LINE', '#38bdf8'),
    ('water-consumption', 'Water consumption', 'Volume of water consumed in the period', 'm3', 'NUMBER', 'SUM', 'BAR', '#3b82f6'),
    ('recycled-waste', 'Recycled waste', 'Weight of waste sent to recycling', 'kg', 'NUMBER', 'SUM', 'BAR', '#22c55e'),
    ('electronic-waste', 'Electronic waste', 'Weight of electronic waste collected', 'kg', 'NUMBER', 'SUM', 'BAR', '#8b5cf6'),
    ('co2-avoided', 'CO2 avoided', 'Estimated carbon emissions avoided', 'kgCO2e', 'NUMBER', 'SUM', 'AREA', '#64748b'),
    ('participants', 'Participants', 'People involved in the action', 'people', 'INTEGER', 'SUM', 'BAR', '#d946ef'),
    ('trees-planted', 'Trees planted', 'Number of seedlings planted', 'units', 'INTEGER', 'SUM', 'BAR', '#16a34a')
) AS dados(slug, name, description, unit, "valueType", aggregation, "chartType", "colorHex")
WHERE universidade.slug = 'smart-campus'
ON CONFLICT ("universityId", slug) DO NOTHING;

-- 4. Usuários para entrar no sistema: um administrador, um editor e um visualizador.
--    Senha dos três: smart@123456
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
    ('administrador', 'Marina Souza', 'admin@smartcampus.dev', '$2b$10$fhSN0BCBkHDuFLZ/KJa1mOqb/bwlHGcSEnIbuW9W3DS85kY74Qg8m', 'UNIVERSITY_ADMIN', 'Coordenação de Sustentabilidade'),
    ('editor', 'Rafael Lima', 'editor@smartcampus.dev', '$2b$10$fhSN0BCBkHDuFLZ/KJa1mOqb/bwlHGcSEnIbuW9W3DS85kY74Qg8m', 'EDITOR', 'Analista de Projetos Ambientais'),
    ('visualizador', 'Beatriz Alves', 'viewer@smartcampus.dev', '$2b$10$fhSN0BCBkHDuFLZ/KJa1mOqb/bwlHGcSEnIbuW9W3DS85kY74Qg8m', 'VIEWER', 'Assessoria de Comunicação')
) AS dados(slug, name, email, "passwordHash", role, "jobTitle")
WHERE universidade.slug = 'smart-campus'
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
  'smart@123456' AS senha
FROM "University" universidade
JOIN "User" usuario ON usuario."universityId" = universidade.id
WHERE universidade.slug = 'smart-campus'
ORDER BY usuario.role;
