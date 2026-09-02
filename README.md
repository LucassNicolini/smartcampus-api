# Smart Campus API

API multi-tenant do Smart Campus, construída com **Fastify + TypeScript + Prisma + Zod**, com WebSocket para atualização dos dashboards em tempo real e rate limit em todas as rotas.

Cada universidade é um tenant isolado: todo dado consultado ou gravado é filtrado pelo `universityId` resolvido a partir do token da sessão, nunca por um parâmetro enviado pelo cliente.

## Stack

| Camada        | Tecnologia                                                        |
| ------------- | ----------------------------------------------------------------- |
| HTTP          | Fastify 5                                                         |
| Validação     | Zod + `fastify-type-provider-zod` (valida body/params/query)      |
| Banco         | PostgreSQL + Prisma ORM 7 (driver adapter `@prisma/adapter-pg`)   |
| Autenticação  | JWT (`@fastify/jwt`) expirando à meia-noite + hash bcrypt         |
| Tempo real    | `@fastify/websocket` com canais por universidade e atividade      |
| Rate limit    | `@fastify/rate-limit` global + limites específicos por rota       |
| Documentação  | OpenAPI 3.1 (@fastify/swagger) em `/docs`, gerada dos schemas Zod |
| Armazenamento | Cloudflare R2 via URLs pré-assinadas (S3 API)                     |

## Como rodar

```bash
cp .env.example .env
npm install
docker compose up -d
npm run prisma:migrate
npm run db:seed
npm run dev
```

A API sobe na porta do `.env` (`PORT`, hoje `3334`), a documentação em `http://localhost:3334/docs` e o WebSocket em `ws://localhost:3334/ws`. Ao trocar a porta, ajuste também `PUBLIC_URL` (usado nas URLs das imagens gravadas localmente) e o `.env.local` do front.

> O `npm install` desta máquina exige aprovação dos scripts de instalação. Se o Prisma reclamar de engines, rode `npm install-scripts approve @prisma/client prisma @prisma/engines esbuild` e repita o `npm install`.

### Scripts

| Script                   | Descrição                                      |
| ------------------------ | ---------------------------------------------- |
| `npm run dev`            | Servidor com reload (`tsx watch`)              |
| `npm run build`          | Compila para `dist`                            |
| `npm start`              | Executa o build                                |
| `npm run lint`           | ESLint (flat config) + Prettier                |
| `npm run typecheck`      | `tsc --noEmit`                                 |
| `npm run prisma:migrate` | Cria/aplica migrations em desenvolvimento      |
| `npm run db:seed`        | Cria as ODS, uma universidade e 3 usuários     |
| `npm run db:seed:sql`    | Gera o `prisma/seed.sql` a partir do seed-data |
| `npm run db:reset`       | Recria o banco e roda o seed                   |
| `npm run docs:export`    | Gera o `openapi.json` a partir das rotas       |

## Configuração do Prisma

O projeto usa **Prisma 7**, que mudou onde a conexão é declarada:

- o `prisma/schema.prisma` tem só `provider` no bloco `datasource` — a partir do Prisma 7 a propriedade `url` não é mais aceita ali e o editor acusa erro se ela existir;
- a URL usada pelo CLI (`migrate`, `db push`, `studio`, `seed`) fica no `prisma.config.ts`, em `datasource.url`, lida do `DATABASE_URL`;
- a aplicação conecta por **driver adapter**: o `src/lib/prisma.ts` cria `new PrismaPg({ connectionString: env.DATABASE_URL })` e passa em `adapter` para o `PrismaClient`. Sem o adapter o cliente do Prisma 7 nem inicializa (`PrismaClient was instantiated without any options`), o que vale também para scripts soltos como o `prisma/seed.ts`.

## Documentação (OpenAPI)

A documentação é gerada pelo **@fastify/swagger** direto dos schemas Zod das rotas: o que está na
documentação é exatamente o que a API valida e serializa, sem arquivo paralelo para manter.

| Endereço                          | Conteúdo                                           |
| --------------------------------- | -------------------------------------------------- |
| `http://localhost:3333/docs`      | Swagger UI                                         |
| `http://localhost:3333/docs/json` | Especificação OpenAPI 3.1 em JSON                  |
| `http://localhost:3333/docs/yaml` | Especificação OpenAPI 3.1 em YAML                  |
| `openapi.json`                    | Cópia versionada, gerada por `npm run docs:export` |

Todas as 62 operações (42 caminhos) trazem `operationId`, resumo, descrição, schema de cada
parâmetro, do corpo e de **cada resposta**, incluindo os erros possíveis (401, 403, 404, 409, 413,
422, 429, 503). A página inicial do Swagger UI explica autenticação, isolamento entre
universidades, perfis de acesso, rate limit, WebSocket e o formato dos erros.

### Testar pelo Swagger UI

1. Abra `POST /api/v1/auth/login` e envie um dos usuários do seed.
2. Copie o `token` da resposta.
3. Clique em **Authorize**, cole o token e confirme (a autorização fica salva entre recarregamentos).
4. As rotas protegidas passam a responder normalmente; as rotas públicas funcionam sem token.

Para a ingestão IoT, use o campo `ingestKey` do **Authorize** com o token devolvido por
`POST /api/v1/ingest-tokens` — ele vai no header `x-api-key`, não no `Authorization`.

### Organização

Os endpoints são agrupados por tag, cada uma com descrição própria: `health`, `auth`,
`universities`, `users`, `categories`, `metrics`, `activities`, `records`, `ingest`, `dashboard`,
`uploads`, `ingest-tokens` e `public`.

Os schemas ficam em `src/schemas/entities.ts` (entidades devolvidas pela API),
`src/schemas/responses.ts` (envelopes de lista, paginação e erros) e `src/docs/openapi.ts`
(informações gerais, tags e configuração do Swagger UI).

### Geração de clientes

Com o `openapi.json` é possível gerar um cliente tipado, por exemplo:

```bash
npx openapi-typescript openapi.json -o ../smartcampus-web/lib/api-types.ts
```

O `GET /activities/{id}/records/export` é a única rota que não devolve JSON: a resposta é
`text/csv`, conforme descrito na própria documentação.

## Modelo de dados

```
University 1─n User
University 1─n Category (as 17 ODS ficam com universityId = null e isSystem = true)
University 1─n MetricTemplate        catálogo de tipos de medição da universidade
University 1─n Activity
Activity   n─n Category              via ActivityCategory
Activity   n─n User                  responsáveis, via ActivityResponsible
Activity   1─n ActivityMetric        configuração de quais medições a atividade aceita
Activity   1─n ActivityRecord        cada valor recebido (IoT, manual ou importação)
University 1─n IngestToken           chave usada pelos dispositivos IoT
```

Pontos importantes:

- Todas as chaves primárias são **UUID** e todas as tabelas de domínio possuem **slug** (`@@unique([universityId, slug])`).
- `Activity.mapX` e `Activity.mapY` guardam a posição do pin **em porcentagem** (0–100) da imagem do mapa do campus, o que mantém o pin correto em qualquer resolução.
- As 17 ODS são categorias de sistema, compartilhadas por todas as universidades e não editáveis. Cada universidade pode criar categorias próprias, sempre com uma imagem vetorial (`iconUrl`).
- `ActivityMetric` é o que responde "com qual tipo de registro estou recebendo": define chave, unidade, tipo do valor (`NUMBER`, `INTEGER`, `BOOLEAN`, `TEXT`), agregação (`SUM`, `AVG`, `MIN`, `MAX`, `LAST`, `COUNT`) e o tipo de gráfico sugerido.
- `ActivityRecord` grava o valor na coluna compatível com o tipo da medição e mantém `source` (`MANUAL`, `DEVICE`, `IMPORT`).
- Uma atividade pode ter **vários responsáveis**: a tabela `ActivityResponsible` liga atividade e usuário. Nas rotas, `responsibleIds` (entrada) e `responsibles` (saída) substituem o antigo `responsibleId`.
- O schema só tem colunas que alguma tela usa. `University`, por exemplo, guarda nome, sigla, cidade, estado, e-mail de contato, `logoUrl`, a imagem do mapa e a descrição dele — nada de site, cores ou dimensões da imagem (a proporção do mapa é medida da própria imagem no front).
- As exceções são colunas de infraestrutura, que não aparecem em tela mas sustentam funcionalidades: `slug` (rotas), `University.timezone` (expiração do token à meia-noite), `University.isActive` (tenant fora do ar), `createdById` (autoria dos registros) e `createdAt`/`updatedAt`.
- **Nada é apagado pela API**: não existem rotas `DELETE` para universidades, usuários, categorias, atividades, medições, registros ou tokens. Para retirar algo de circulação use `isActive = false` (usuários e categorias), o `status` da atividade ou a revogação do token.

## Isolamento entre universidades

1. O login devolve um JWT com `universityId`.
2. `request.tenantId()` resolve o tenant a partir do token — o cliente não pode trocar de universidade.
3. Um `SUPER_ADMIN` (sem universidade) pode escolher o tenant via header `x-university-id`.
4. Toda query recebe `universityId` no `where`, inclusive nas buscas por slug e nas sub-rotas (`records`, `metrics`).
5. Categorias visíveis = categorias da universidade + ODS de sistema.
6. Rotas públicas resolvem a universidade pelo slug da URL e só devolvem atividades com `isPublic = true` e status diferente de `DRAFT`.
7. O filtro de categorias do mapa público lista apenas as categorias que têm ao menos uma dessas atividades, com o total de cada uma: categoria sem atividade não aparece.

## Perfis de acesso

| Papel              | Pode                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| `UNIVERSITY_ADMIN` | Configurar a universidade, usuários, categorias, atividades e tokens            |
| `ACTION_MANAGER`   | Gerenciar as **ações** da universidade, com os registros e as medições delas    |
| `PROJECT_MANAGER`  | Gerenciar os **projetos** da universidade, com os registros e as medições deles |
| `SUPER_ADMIN`      | Criar universidades e atuar em qualquer tenant                                  |

A leitura é liberada para os três primeiros perfis; o escopo vale para a escrita. Um
`ACTION_MANAGER` que tente criar ou alterar uma atividade `PROJECT` (ou lançar registro/medição
nela) recebe `403`, e vice-versa — a checagem está em `assertRoleCanManageKind` e
`assertRoleCanManageActivity` (`src/modules/activities/activities.service.ts`).

O usuário não tem campo de cargo: nome, e-mail, perfil e situação bastam.

O seed cria um usuário de cada um dos três primeiros perfis. O `SUPER_ADMIN` permanece disponível
no sistema para operar várias universidades, mas não é criado automaticamente.

## Limite dos textos

Nomes (título da atividade, nome de pessoa, de categoria, de tipo de medição, de dispositivo e a
referência do local) aceitam **50 caracteres**; textos livres (resumo e descrição da atividade,
descrição de categoria e de tipo de medição, observação do registro e descrição do mapa) aceitam
**400**; o nome da universidade aceita **80**. Passar do limite devolve `422` com o campo apontado.

## Regras de gravação

Além dos perfis, as rotas de escrita aplicam estas regras:

| Regra                                                                                            | Resposta |
| ------------------------------------------------------------------------------------------------ | -------- |
| Nome de categoria repetido na universidade (inclui os 17 ODS padrão, sem diferenciar maiúsculas) | `409`    |
| Nome de tipo de medição repetido na universidade                                                 | `409`    |
| E-mail de usuário já usado na plataforma                                                         | `409`    |
| O próprio usuário logado tentando se inativar ou trocar o próprio perfil                         | `403`    |
| Trocar o tipo do valor (`valueType`) de uma medição que já tem registros                         | `422`    |
| Valor não numérico em uma medição numérica, tanto ao criar quanto ao corrigir um registro        | `422`    |
| Categoria dos ODS padrão sendo editada                                                           | `403`    |
| Gestor de ações mexendo em projeto (e o contrário)                                               | `403`    |

A criação de universidade (`POST /universities`, exclusiva do SUPER_ADMIN) roda em transação: universidade,
os 12 tipos de medição padrão e o administrador inicial entram juntos, então um e-mail repetido não deixa
universidade pela metade no banco.

O CSV de `GET /activities/:id/records/export` sai com BOM UTF-8, quebra de linha `CRLF` e campos entre aspas
quando têm vírgula, ponto e vírgula, aspas ou quebra de linha — abre direto no Excel sem embaralhar colunas.

## Nada é excluído

A API não expõe nenhuma rota `DELETE` de dados: universidades, usuários, categorias, atividades,
medições, registros e tokens não podem ser apagados. Em vez de excluir:

| Para tirar de circulação | Use                                             |
| ------------------------ | ----------------------------------------------- |
| Usuário                  | `isActive = false` (o login passa a ser negado) |
| Categoria própria        | `isActive = false`                              |
| Atividade                | `status = PAUSED` ou `COMPLETED`, `isPublic`    |
| Token de dispositivo     | `POST /ingest-tokens/:id/revoke`                |

A única rota `DELETE` que restou é `DELETE /uploads`, que remove um arquivo do bucket R2 — não
apaga registro nenhum do banco.

## Expiração do token

O login não usa um prazo fixo: o JWT é assinado com `exp` na **meia-noite seguinte no fuso da
universidade** do usuário (`University.timezone`; `DEFAULT_TIMEZONE` quando o usuário não tem
universidade). A resposta do login devolve `expiresAt` para o cliente saber a hora exata.

- Entrando às 09:00 em `America/Sao_Paulo`, o token vale até 00:00 do dia seguinte (15 horas).
- Entrando às 23:50, o token vale 10 minutos — é o comportamento pedido: o token morre na virada do dia.
- Depois da expiração as rotas protegidas devolvem `401` e o front encerra a sessão automaticamente.

O cálculo está em `src/lib/session-expiration.ts` e usa `Intl` para respeitar o horário de verão
do fuso configurado.

## Rotas

Prefixo REST: `/api/v1`.

### Autenticação

| Método | Rota                    | Descrição                             |
| ------ | ----------------------- | ------------------------------------- |
| POST   | `/auth/login`           | Login por e-mail e senha (10 req/min) |
| GET    | `/auth/me`              | Perfil da sessão                      |
| POST   | `/auth/change-password` | Troca de senha                        |

### Universidades

| Método | Rota                        | Descrição                                           |
| ------ | --------------------------- | --------------------------------------------------- |
| GET    | `/universities`             | Lista (super admin vê todas)                        |
| POST   | `/universities`             | Cria universidade, admin inicial e tipos de medição |
| GET    | `/universities/current`     | Universidade da sessão                              |
| PATCH  | `/universities/current`     | Atualiza dados institucionais, logo e mapa          |
| PUT    | `/universities/current/map` | Define a imagem do mapa do campus                   |
| GET    | `/universities/slug/:slug`  | Busca por slug                                      |
| GET    | `/universities/:id`         | Busca por id                                        |
| PATCH  | `/universities/:id`         | Atualiza por id                                     |

### Usuários, categorias e tipos de medição

| Método    | Rota                                    | Descrição                               |
| --------- | --------------------------------------- | --------------------------------------- |
| GET/POST  | `/users`                                | Lista e cria usuários do tenant         |
| GET/PATCH | `/users/:id`                            | Detalhe e atualização                   |
| GET       | `/categories?scope=all\|system\|custom` | ODS padrão + categorias da universidade |
| POST      | `/categories`                           | Cria categoria com imagem vetorial      |
| GET/PATCH | `/categories/:id`                       | Somente categorias próprias             |
| GET/POST  | `/metrics/templates`                    | Catálogo de tipos de medição            |
| POST      | `/metrics/templates/restore-defaults`   | Recria os tipos padrão                  |
| PATCH     | `/metrics/templates/:id`                | Manutenção do catálogo                  |
| GET/POST  | `/metrics/activity/:activityId`         | Medições configuradas em uma atividade  |
| PATCH     | `/metrics/:id`                          | Manutenção da medição da atividade      |

### Atividades e registros

| Método | Rota                             | Descrição                                                                  |
| ------ | -------------------------------- | -------------------------------------------------------------------------- |
| GET    | `/activities`                    | Lista com busca, tipo, status, categorias e período (`startFrom`, `endTo`) |
| GET    | `/activities/map`                | Atividades com pin para o mapa administrativo                              |
| GET    | `/activities/slug/:slug`         | Detalhe por slug                                                           |
| GET    | `/activities/:id`                | Detalhe por id                                                             |
| GET    | `/activities/:id/dashboard`      | Séries e agregações por medição                                            |
| POST   | `/activities`                    | Cria atividade com categorias, pin e medições                              |
| PATCH  | `/activities/:id`                | Atualiza atividade                                                         |
| PUT    | `/activities/:id/location`       | Grava o pin (x/y em %) no mapa do campus                                   |
| GET    | `/activities/:id/records/export` | Exporta registros em CSV                                                   |
| GET    | `/records`                       | Lista registros com filtros                                                |
| POST   | `/records`                       | Cria um registro ou um lote (até 500)                                      |
| PATCH  | `/records/:id`                   | Atualiza registro                                                          |
| GET    | `/dashboard/overview`            | Indicadores consolidados da universidade                                   |

### Rotas públicas

| Método | Rota                                                              | Descrição                        |
| ------ | ----------------------------------------------------------------- | -------------------------------- |
| GET    | `/public/universities`                                            | Universidades ativas             |
| GET    | `/public/universities/:university`                                | Perfil público e mapa do campus  |
| GET    | `/public/universities/:university/categories`                     | Categorias para o filtro do mapa |
| GET    | `/public/universities/:university/activities`                     | Pins do mapa com filtros         |
| GET    | `/public/universities/:university/activities/:activity`           | Detalhe público da atividade     |
| GET    | `/public/universities/:university/activities/:activity/dashboard` | Dados dos gráficos públicos      |
| GET    | `/public/universities/:university/activities/:activity/records`   | Últimos registros                |

### Ingestão de dados por dispositivos (IoT)

Cada universidade cria tokens em `/ingest-tokens`. O token completo (`sc_<prefixo>_<segredo>`) só aparece na criação; o banco guarda apenas o hash.

```bash
curl -X POST http://localhost:3333/api/v1/ingest/records \
  -H "x-api-key: sc_ab12cd34_<segredo>" \
  -H "content-type: application/json" \
  -d '{
    "activitySlug": "captacao-de-chuva-bloco-a",
    "metricKey": "rainfall",
    "value": 12.4,
    "recordedAt": "2026-08-28T13:00:00.000Z"
  }'
```

Lote:

```json
{
  "activitySlug": "monitoramento-de-energia-do-campus",
  "records": [
    { "metricKey": "electricity-consumption", "value": 934.2 },
    { "metricKey": "energy-generation", "value": 612.8 }
  ]
}
```

Um token pode ser restrito a uma atividade (`activityId`), e nesse caso só aceita registros dela.

## Tempo real (WebSocket)

Endpoint: `ws://localhost:3333/ws`

Assinatura por query string:

```
ws://localhost:3333/ws?activitySlug=captacao-de-chuva-bloco-a&universitySlug=campus-verde
ws://localhost:3333/ws?universityId=<uuid>&token=<jwt>
```

Ou por mensagem:

```json
{ "type": "subscribe", "activityId": "<uuid>" }
{ "type": "unsubscribe", "channel": "activity:<uuid>" }
{ "type": "ping" }
```

Canais:

- `activity:<id>` — liberado sem token quando a atividade é pública (usado pelos dashboards públicos).
- `university:<id>` — exige JWT da própria universidade (usado pelo painel administrativo).

Eventos publicados: `record.created`, `record.updated`, `activity.created`, `activity.updated`, `metric.created`, `metric.updated`, `category.changed`, `university.updated`.

Formato:

```json
{
  "event": "record.created",
  "channel": "activity:6f0c...",
  "universityId": "0b2f...",
  "activityId": "6f0c...",
  "payload": { "count": 1, "records": [{ "metricKey": "rainfall", "numericValue": 12.4 }] },
  "at": "2026-08-28T13:00:00.000Z"
}
```

Cada registro gravado (manual ou por dispositivo) publica o evento, e o front invalida as queries do TanStack Query correspondentes — o dashboard atualiza sem reload.

## Rate limit

Limite global de `RATE_LIMIT_MAX` requisições por `RATE_LIMIT_WINDOW`, com chave por token/api-key e, na ausência deles, por IP. Limites específicos: login 10/min, troca de senha 5/5min, criação de token 20/min, upload pré-assinado 60/min, registros manuais 600/min, ingestão IoT 1200/min, rotas públicas 120–240/min. O `/health` e o WebSocket ficam fora do limite.

## Armazenamento de imagens

O usuário nunca digita caminho de imagem: as telas abrem o seletor de arquivos e mandam o arquivo
para `POST /uploads/file` (`multipart/form-data` com os campos `file` e `target`). A rota devolve a
URL pública que é gravada no cadastro.

| Cenário                      | Onde o arquivo fica                                                       |
| ---------------------------- | ------------------------------------------------------------------------- |
| Variáveis `R2_*` preenchidas | vai para o bucket Cloudflare R2 e a URL usa `R2_PUBLIC_URL`               |
| Sem R2 (padrão de dev)       | é gravado em `UPLOAD_DIR` (`storage/uploads`) e servido em `/uploads/...` |

Assim o upload funciona desde o primeiro `npm run dev`, sem depender do bucket. `GET /uploads/config`
informa qual dos dois está ativo (`storage: 'r2' | 'local'`) e o tamanho máximo aceito
(`R2_UPLOAD_MAX_SIZE`, 10 MB por padrão). Aceita PNG, JPEG, WEBP e SVG.

Destinos (`target`): `university-logo`, `university-map` e `category-icon`. A chave
inclui a universidade da sessão, então imagens de instituições diferentes nunca se misturam.

`POST /uploads/presign` continua disponível para quem quiser enviar direto do navegador para o R2
(fluxo com URL pré-assinada), e `DELETE /uploads` remove um arquivo do bucket.

## Seed

O seed cria o mínimo para entrar no sistema, sem depender de variável de ambiente: os dados ficam
declarados em [`prisma/seed-data.ts`](prisma/seed-data.ts) (universidade, usuários e senha) junto
com as 17 ODS (`src/modules/categories/sdg.ts`) e os 12 tipos de medição
(`src/modules/metrics/default-templates.ts`).

O que é criado:

- as 17 ODS como categorias de sistema, com imagem vetorial (compartilhadas por todas as universidades);
- **uma universidade**, já com o logo, a imagem de mapa de exemplo e os 12 tipos de medição padrão;
- **três usuários** dessa universidade, um de cada perfil, todos com a mesma senha.

| Usuário                  | Perfil             |
| ------------------------ | ------------------ |
| `admin@smartcampus.dev`  | `UNIVERSITY_ADMIN` |
| `editor@smartcampus.dev` | `EDITOR`           |
| `viewer@smartcampus.dev` | `VIEWER`           |

Senha dos três: `smart@123456`. Nenhum `SUPER_ADMIN` é criado.

### Opção 1: rodar pelo Node

```bash
npm run db:seed
```

### Opção 2: rodar o SQL direto no banco

[`prisma/seed.sql`](prisma/seed.sql) faz exatamente o mesmo, em SQL puro. Abra o arquivo no DBeaver
(ou em qualquer cliente) conectado ao banco do Smart Campus e execute o script inteiro; por linha de
comando:

```bash
psql -U postgres -h localhost -d smartcampus -f prisma/seed.sql
```

O banco precisa estar com as tabelas criadas (`npm run prisma:migrate` ou `npm run db:push`). No
final o próprio script mostra uma tabela com a universidade, os e-mails, os perfis e a senha.

O arquivo é gerado a partir do mesmo `prisma/seed-data.ts`, então os dois caminhos nunca divergem:

```bash
npm run db:seed:sql
```

Rode esse comando depois de alterar o `seed-data.ts` (inclusive para trocar a senha, que entra no
SQL já como hash bcrypt).

### Rodar mais de uma vez

Os dois caminhos são idempotentes: nada é duplicado. As ODS que já existem são mantidas, a
universidade tem os dados institucionais atualizados e os usuários têm nome, perfil e senha
regravados. A imagem do mapa do campus só é preenchida se ainda estiver vazia, para não sobrescrever
um mapa real que já tenha sido enviado.

### Outra universidade

Para subir o sistema para outra instituição, altere o `slug`, o nome e os e-mails em
`prisma/seed-data.ts` e rode o seed novamente (ou gere um novo `seed.sql`). Cada execução com um
`slug` diferente cria uma universidade nova, com os próprios usuários e tipos de medição, sem tocar
nas existentes.

## Estrutura

```
prisma/
  schema.prisma          modelo de dados
  seed-data.ts           universidade, usuários e senha do seed
  seed.ts                seed executado pelo Node
  seed.sql               mesmo seed em SQL, para rodar no banco
  generate-sql.ts        gera o seed.sql a partir do seed-data
src/
  app.ts                 montagem do Fastify (cors, rate limit, jwt, swagger, ws)
  server.ts              bootstrap e shutdown
  env.ts                 variáveis de ambiente validadas com Zod
  routes.ts              registro dos módulos
  lib/                   prisma, slug, senha, erros, storage R2, fuso do token
  plugins/               autenticação/tenant e tratamento de erros
  modules/               auth, universities, users, categories, activities,
                         metrics, records, dashboard, public, uploads, tokens
  ws/                    hub de canais e rota do WebSocket
  schemas/               schemas Zod compartilhados
```
