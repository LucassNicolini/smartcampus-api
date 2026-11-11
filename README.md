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
docker compose up -d postgres
npm run prisma:migrate
npm run db:seed
npm run dev
```

A API sobe na porta do `.env` (`PORT`, hoje `3334`), a documentação em `http://localhost:3334/docs` e o WebSocket em `ws://localhost:3334/ws`. Ao trocar a porta, ajuste também `PUBLIC_URL` (usado nas URLs das imagens gravadas localmente) e o `.env.local` do front.

> O `npm install` desta máquina exige aprovação dos scripts de instalação. Se o Prisma reclamar de engines, rode `npm install-scripts approve @prisma/client prisma @prisma/engines esbuild` e repita o `npm install`.

### Rodar API e banco com Docker

Requer Docker Engine/Docker Desktop com containers Linux e Docker Compose v2. Dentro deste repositório:

```bash
cp .env.docker.example .env.docker
# Edite .env.docker e defina JWT_SECRET e as credenciais do banco.
docker compose --env-file .env.docker up -d --build --wait
```

No PowerShell, use `Copy-Item .env.docker.example .env.docker` para copiar o arquivo.
Para gerar um segredo, execute `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

A API fica em `http://localhost:3333/api/v1`, o health check em
`http://localhost:3333/api/v1/health` e o Swagger em `http://localhost:3333/docs`.
O Compose espera o PostgreSQL ficar pronto; depois, a API aplica `prisma migrate deploy`
antes de iniciar. Não é necessário instalar Node.js no host para executar os containers.

Para popular um banco novo com os dados de exemplo, execute uma vez:

```bash
docker compose --env-file .env.docker run --rm --no-deps api npm run db:seed
```

O seed inclui usuários e dados de demonstração; consulte as credenciais na seção de seed deste README.
Ele é opcional e não roda automaticamente em cada inicialização.

O volume `smartcampus-postgres` mantém os dados do banco e `smartcampus-uploads` mantém as
imagens enviadas quando o R2 não está configurado. O volume do PostgreSQL existente foi
mantido. Em um volume já inicializado, alterar `POSTGRES_USER`, `POSTGRES_PASSWORD` ou
`POSTGRES_DB` no arquivo não altera os usuários, senhas ou bancos existentes.
O banco é publicado somente em `127.0.0.1:5432` para ferramentas locais.

Se alterar as credenciais, ajuste também `DATABASE_URL`, mantendo `postgres:5432` como
host e porta internos; caracteres especiais nas credenciais da URL devem ser codificados.
`API_PORT` altera a porta publicada, enquanto a API continua na porta `3333` no container.
Ao mudar a porta pública ou usar um domínio, ajuste `PUBLIC_URL`, `CORS_ORIGINS` e as URLs
públicas do web. Para usar R2, preencha as variáveis `R2_*` no `.env.docker`.

Este Compose cria a rede `smartcampus-network` para o repositório `smartcampus-web`.
Suba a API antes do web e use o mesmo `DOCKER_NETWORK` nos dois arquivos de ambiente.
Para desenvolver com a API fora do Docker, continue usando `.env` e suba somente
`docker compose up -d postgres`.

```bash
docker compose --env-file .env.docker logs -f api
docker compose --env-file .env.docker down
```

`down` preserva os volumes. A opção `down -v` apaga o banco e os uploads persistidos.
Pare o web antes de executar `down` na API para liberar a rede compartilhada.

### Scripts

| Script                   | Descrição                                      |
| ------------------------ | ---------------------------------------------- |
| `npm run dev`            | Servidor com reload (`tsx watch`)              |
| `npm run build`          | Compila para `dist`                            |
| `npm start`              | Executa o build                                |
| `npm run lint`           | ESLint (flat config) + Prettier                |
| `npm run typecheck`      | `tsc --noEmit`                                 |
| `npm run prisma:migrate` | Cria/aplica migrations em desenvolvimento      |
| `npm run prisma:deploy`  | Aplica as migrations pendentes (sem criar)     |
| `npm run db:seed`        | Cria as ODS, uma universidade e 3 usuários     |
| `npm run db:seed:sql`    | Gera o `prisma/seed.sql` a partir do seed-data |
| `npm run db:reset`       | Recria o esquema e reaplica as migrations      |
| `npm run docs:export`    | Gera o `openapi.json` a partir das rotas       |

Após o reset, execute `npm run db:seed` para repor os dados iniciais.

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

Todas as 40 operações (30 caminhos) trazem `operationId`, resumo, descrição, schema de cada
parâmetro, do corpo e de **cada resposta**, incluindo os erros possíveis (401, 403, 404, 409, 413,
422, 429, 503). A página inicial do Swagger UI explica autenticação, isolamento entre
universidades, perfis de acesso, rate limit, WebSocket e o formato dos erros.

### Testar pelo Swagger UI

1. Abra `POST /api/v1/auth/login` e envie um dos usuários do seed.
2. Copie o `token` da resposta.
3. Clique em **Authorize**, cole o token e confirme (a autorização fica salva entre recarregamentos).
4. As rotas protegidas passam a responder normalmente; as rotas públicas funcionam sem token.

### Organização

Os endpoints são agrupados por tag, cada uma com descrição própria: `health`, `auth`,
`universities`, `users`, `categories`, `activities`, `movements`, `dashboard`, `uploads` e
`public`.

Os schemas ficam em `src/schemas/entities.ts` (entidades devolvidas pela API),
`src/schemas/responses.ts` (envelopes de lista, paginação e erros) e `src/docs/openapi.ts`
(informações gerais, tags e configuração do Swagger UI).

### Geração de clientes

Com o `openapi.json` é possível gerar um cliente tipado, por exemplo:

```bash
npx openapi-typescript openapi.json -o ../smartcampus-web/lib/api-types.ts
```

## Modelo de dados

```
University 1─n User
University 1─n Category (as 17 ODS ficam com universityId = null e isSystem = true)
University 1─n Activity
Activity   n─n Category              via ActivityCategory
Activity   n─n User                  responsáveis, via ActivityResponsible
Activity   1─n ActivityMovement      movimentações lançadas nas ações
```

Pontos importantes:

- Todas as chaves primárias são **UUID** e todas as tabelas de domínio possuem **slug** (`@@unique([universityId, slug])`), menos `ActivityMovement`, que só é acessada pela atividade.
- `Activity.mapX` e `Activity.mapY` guardam a posição do pin **em porcentagem** (0–100) da imagem do mapa do campus, o que mantém o pin correto em qualquer resolução.
- As 17 ODS são categorias de sistema, compartilhadas por todas as universidades e não editáveis. Cada universidade pode criar categorias próprias, sempre com uma imagem vetorial (`iconUrl`).
- `Activity.externalUrl` guarda o link externo dos **projetos** (URL `http`/`https`, até 500 caracteres). É obrigatório quando o tipo final é `PROJECT`, tanto no `POST` quanto no `PATCH` (no `PATCH` vale o valor enviado ou o já gravado), e fica nulo nas ações; projetos antigos, criados antes do campo, continuam com nulo no banco. Projeto sem link devolve `422` (`Informe o link externo do projeto.`).
- `ActivityMovement` registra o que foi realizado em uma **ação**: nome (3–80 caracteres), descrição (3–400), quantidade (`Float` maior que zero, aceita decimais), data da movimentação (`movedAt`, obrigatória) e quem lançou (`createdById`, relação `MovementCreatedBy`, vira nulo se o usuário sair). A chave para a atividade é `onDelete: Cascade` e o índice `(activityId, movedAt)` sustenta as listas por data. Movimentações não são editadas nem excluídas.
- As listas e os detalhes de atividade (internos e públicos) devolvem `externalUrl`, `_count.movements` e `movementsTotal` (soma das quantidades).
- Uma atividade pode ter **vários responsáveis**: a tabela `ActivityResponsible` liga atividade e usuário. Nas rotas, `responsibleIds` (entrada) e `responsibles` (saída) substituem o antigo `responsibleId`.
- O schema só tem colunas que alguma tela usa. `University`, por exemplo, guarda nome, cidade, estado, e-mail de contato, a imagem do mapa e a descrição dele — nada de site, cores ou dimensões da imagem (a proporção do mapa é medida da própria imagem no front).
- As exceções são colunas de infraestrutura, que não aparecem em tela mas sustentam funcionalidades: `slug` (rotas), `University.timezone` (expiração do token à meia-noite), `University.isActive` (tenant fora do ar), `createdById` (autoria das movimentações) e `createdAt`/`updatedAt`.
- **Nada é apagado pela API**: não existem rotas `DELETE` para universidades, usuários, categorias, atividades ou movimentações. Para retirar algo de circulação use `isActive = false` (usuários e categorias) ou o `status` da atividade.

### Migrations

São duas migrations em `prisma/migrations`, e `npm run prisma:deploy` (ou `npm run prisma:migrate`)
aplica as duas em um banco novo:

- `20260830163226_create_schema` — a migration inicial;
- `20260929120000_movements_and_project_link` — incremental: adiciona `Activity.externalUrl` e a
  tabela `ActivityMovement`, remove as tabelas de tipos de medição, medições, registros e tokens de
  dispositivo e os enums que só elas usavam, e aplica o drift acumulado desde a inicial (colunas
  antigas removidas, perfis `EDITOR`/`VIEWER` convertidos em `ACTION_MANAGER` e o antigo
  `Activity.responsibleId` copiado para `ActivityResponsible` antes de a coluna sair).

## Isolamento entre universidades

1. O login devolve um JWT com `universityId`.
2. `request.tenantId()` resolve o tenant a partir do token — o cliente não pode trocar de universidade.
3. Um `SUPER_ADMIN` (sem universidade) pode escolher o tenant via header `x-university-id`.
4. Toda query recebe `universityId` no `where`, inclusive nas buscas por slug e nas sub-rotas (`movements`).
5. Categorias visíveis = categorias da universidade + ODS de sistema.
6. Rotas públicas resolvem a universidade pelo slug da URL e só devolvem atividades com `isPublic = true` e status diferente de `DRAFT`.
7. O filtro de categorias do mapa público lista apenas as categorias que têm ao menos uma dessas atividades, com o total de cada uma: categoria sem atividade não aparece. Com `?kind=PROJECT|ACTION` a contagem considera só as atividades daquele tipo, e as categorias sem atividade do tipo também ficam de fora.

## Perfis de acesso

| Papel              | Pode                                                                   |
| ------------------ | ---------------------------------------------------------------------- |
| `UNIVERSITY_ADMIN` | Configurar a universidade, usuários, categorias e atividades           |
| `ACTION_MANAGER`   | Criar ações e gerenciar apenas as ações em que é responsável, incluindo suas movimentações |
| `PROJECT_MANAGER`  | Criar projetos e gerenciar apenas os projetos em que é responsável                              |
| `SUPER_ADMIN`      | Criar universidades e atuar em qualquer tenant                         |

Administradores têm acesso completo aos cadastros e às atividades da universidade.
Gestores consultam e alteram apenas atividades do seu tipo em que constam como responsáveis;
a mesma restrição vale para detalhes, pins, movimentações, totais, categorias e séries do dashboard.
Atividades criadas por gestores já os incluem como responsáveis. Somente administradores podem
atribuir ou alterar responsáveis e acessar o cadastro de usuários, a configuração da universidade
e os uploads. Gestores podem consultar categorias para escolher as de suas atividades, mas não
podem criar nem editar categorias.

Movimentações só são lançadas por administradores ou gestores de ações vinculados à ação.
Projetos continuam usando link externo e não recebem lançamentos de movimentação.
As listagens paginadas usam 10 registros por padrão; `perPage` aceita até 100 para seletores.

O usuário não tem campo de cargo: nome, e-mail, perfil e situação bastam.

O seed cria um usuário de cada um dos três primeiros perfis. O `SUPER_ADMIN` permanece disponível
no sistema para operar várias universidades, mas não é criado automaticamente.

## Limite dos textos

Nomes (título da atividade, nome de pessoa, de categoria e a referência do local) aceitam
**50 caracteres**; textos livres (resumo e descrição da atividade, descrição de categoria, descrição
da movimentação e descrição do mapa) aceitam **400**; o nome da universidade e o nome da
movimentação aceitam **80**; o link do projeto aceita **500**. Passar do limite devolve `422` com o
campo apontado.

## Regras de gravação

Além dos perfis, as rotas de escrita aplicam estas regras:

| Regra                                                                                            | Resposta |
| ------------------------------------------------------------------------------------------------ | -------- |
| Nome de categoria repetido na universidade (inclui os 17 ODS padrão, sem diferenciar maiúsculas) | `409`    |
| E-mail de usuário já usado na plataforma                                                         | `409`    |
| O próprio usuário logado tentando se inativar ou trocar o próprio perfil                         | `403`    |
| Projeto sem link externo (`externalUrl`) ou com link que não é `http`/`https`                    | `422`    |
| Movimentação lançada em um projeto                                                               | `422`    |
| Movimentação com quantidade zero ou negativa                                                     | `422`    |
| Categoria dos ODS padrão sendo editada                                                           | `403`    |
| Gestor de ações mexendo em projeto (e o contrário)                                               | `403`    |

A criação de universidade (`POST /universities`, exclusiva do SUPER_ADMIN) roda em transação: universidade
e administrador inicial entram juntos, então um e-mail repetido não deixa universidade pela metade no banco.

## Nada é excluído

A API não expõe nenhuma rota `DELETE` de dados: universidades, usuários, categorias, atividades e
movimentações não podem ser apagados. Movimentações também não têm rota de edição: o que foi lançado
fica como está. Em vez de excluir:

| Para tirar de circulação | Use                                             |
| ------------------------ | ----------------------------------------------- |
| Usuário                  | `isActive = false` (o login passa a ser negado) |
| Categoria própria        | `isActive = false`                              |
| Atividade                | `status = PAUSED` ou `COMPLETED`, `isPublic`    |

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

| Método | Rota                        | Descrição                                  |
| ------ | --------------------------- | ------------------------------------------ |
| GET    | `/universities`             | Lista (super admin vê todas)               |
| POST   | `/universities`             | Cria universidade e admin inicial          |
| GET    | `/universities/current`     | Universidade da sessão                     |
| PATCH  | `/universities/current`     | Atualiza dados institucionais e mapa |
| PUT    | `/universities/current/map` | Define a imagem do mapa do campus          |
| GET    | `/universities/slug/:slug`  | Busca por slug                             |
| GET    | `/universities/:id`         | Busca por id                               |
| PATCH  | `/universities/:id`         | Atualiza por id                            |

### Usuários e categorias

| Método    | Rota                                    | Descrição                               |
| --------- | --------------------------------------- | --------------------------------------- |
| GET/POST  | `/users`                                | Lista e cria usuários do tenant         |
| GET/PATCH | `/users/:id`                            | Detalhe e atualização                   |
| GET       | `/categories?scope=all\|system\|custom` | ODS padrão + categorias da universidade |
| POST      | `/categories`                           | Cria categoria com imagem vetorial      |
| GET/PATCH | `/categories/:id`                       | Somente categorias próprias             |

### Atividades e movimentações

| Método | Rota                        | Descrição                                                                  |
| ------ | --------------------------- | -------------------------------------------------------------------------- |
| GET    | `/activities`               | Lista com busca, tipo, status, categorias e período (`startFrom`, `endTo`) |
| GET    | `/activities/map`           | Atividades com pin para o mapa administrativo                              |
| GET    | `/activities/slug/:slug`    | Detalhe por slug                                                           |
| GET    | `/activities/:id`           | Detalhe por id                                                             |
| POST   | `/activities`               | Cria atividade com categorias, pin e link do projeto                       |
| PATCH  | `/activities/:id`           | Atualiza atividade                                                         |
| PUT    | `/activities/:id/location`  | Grava o pin (x/y em %) no mapa do campus                                   |
| GET    | `/activities/:id/movements` | Movimentações da ação, paginadas, com `totalQuantity`                      |
| POST   | `/activities/:id/movements` | Lança uma movimentação na ação (120 req/min)                               |
| GET    | `/movements`                | Movimentações de todas as ações, com filtros e `totalQuantity`             |
| GET    | `/dashboard/overview`       | Indicadores consolidados da universidade                                   |

A lista de atividades aceita `sort=recent|title|movements` (o antigo `sort=records` virou
`sort=movements`, que ordena pelo total movimentado).

O `POST /activities/:id/movements` exige `UNIVERSITY_ADMIN` ou `ACTION_MANAGER`, devolve `422` quando
a atividade é um projeto e publica `movement.created` no WebSocket. Não existem rotas para editar ou
excluir movimentações.

`GET /activities/:id/movements` e a rota pública de movimentações também devolvem `series`: a soma
das quantidades e o número de lançamentos por dia (`bucket`, `count`, `quantity`), de todas as
movimentações da ação, usada nos gráficos.

O `GET /movements` lista as movimentações de todas as ações da universidade, da data mais recente
para a mais antiga, e filtra por `search` (nome e descrição da movimentação e título da ação),
`activityId`, `createdById` e período (`from` / `to`, pela data em que a ação foi feita). O
`totalQuantity` soma todas as movimentações filtradas, não só as da página.

O `GET /dashboard/overview` traz, além dos totais de atividades e categorias, `totals.movements`,
`totals.movementsInPeriod`, a série `movementsSeries` (`bucket`, `total` e `quantity`, agrupada pela
data `movedAt`) e `recentMovements` (as 5 últimas, com a atividade de cada uma).

### Rotas públicas

| Método | Rota                                                              | Descrição                        |
| ------ | ----------------------------------------------------------------- | -------------------------------- |
| GET    | `/public/universities`                                            | Universidades ativas             |
| GET    | `/public/universities/:university`                                | Perfil público e mapa do campus  |
| GET    | `/public/universities/:university/categories`                     | Categorias para o filtro do mapa |
| GET    | `/public/universities/:university/activities`                     | Pins do mapa com filtros         |
| GET    | `/public/universities/:university/activities/:activity`           | Detalhe público da atividade     |
| GET    | `/public/universities/:university/activities/:activity/movements` | Movimentações da ação            |

As categorias e as atividades públicas aceitam `?kind=PROJECT|ACTION`. As movimentações públicas
só existem para ações públicas: `limit` padrão 50 (máximo 200) e a resposta traz `data`, `total` e
`totalQuantity`.

## Tempo real (WebSocket)

Endpoint: `ws://localhost:3333/ws`

Assinatura por query string:

```
ws://localhost:3333/ws?activitySlug=captacao-de-chuva-bloco-a&universitySlug=campus-verde
ws://localhost:3333/ws?universityId=<uuid>&token=<jwt>
ws://localhost:3333/ws?universitySlug=campus-verde
```

Ou por mensagem:

```json
{ "type": "subscribe", "activityId": "<uuid>" }
{ "type": "unsubscribe", "channel": "activity:<uuid>" }
{ "type": "ping" }
```

Canais:

- `activity:<id>` — liberado sem token quando a atividade é pública (usado pelos dashboards públicos).
- `university:<id>` — exige JWT de administrador da própria universidade.
- `managed-university:<id>` — gestores da própria universidade recebem apenas avisos para atualizar as consultas, sem dados ou ids de atividades de outros usuários.
- `public-university:<id>` — aberto, assinado quando vem só `universitySlug`/`universityId`, sem token e
  sem atividade (usado pelo mapa público). Recebe os mesmos eventos da universidade, mas **sem
  `payload`**: só o nome do evento e os ids, para a tela saber quando buscar os dados de novo — ação
  nova no mapa, pin movido ou movimentação lançada aparecem sem F5.

Eventos publicados: `movement.created`, `activity.created`, `activity.updated`, `category.changed`, `university.updated`.

Formato:

```json
{
  "event": "movement.created",
  "channel": "activity:6f0c...",
  "universityId": "0b2f...",
  "activityId": "6f0c...",
  "payload": { "id": "a41d...", "activityId": "6f0c..." },
  "at": "2026-08-28T13:00:00.000Z"
}
```

Cada movimentação lançada publica o evento, e o front invalida as queries do TanStack Query correspondentes — o dashboard atualiza sem reload.

## Rate limit

Limite global de `RATE_LIMIT_MAX` requisições por `RATE_LIMIT_WINDOW`, com chave pelo token da sessão (`Authorization`) e, na ausência dele, por IP. Limites específicos: login 10/min, troca de senha 5/5min, upload 60/min, lançamento de movimentação 120/min, rotas públicas 120–240/min. O `/health` e o WebSocket ficam fora do limite.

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

Destinos (`target`): `university-map` e `category-icon`. A chave
inclui a universidade da sessão, então imagens de instituições diferentes nunca se misturam.

`POST /uploads/presign` continua disponível para quem quiser enviar direto do navegador para o R2
(fluxo com URL pré-assinada), e `DELETE /uploads` remove um arquivo do bucket.

## Seed

O seed cria o mínimo para entrar no sistema, sem depender de variável de ambiente: os dados ficam
declarados em [`prisma/seed-data.ts`](prisma/seed-data.ts) (universidade, usuários e senha) junto
com as 17 ODS (`src/modules/categories/sdg.ts`).

O que é criado:

- as 17 ODS como categorias de sistema, com imagem vetorial (compartilhadas por todas as universidades);
- **uma universidade**, já com a imagem de mapa de exemplo;
- **três usuários** dessa universidade, um de cada perfil, todos com a mesma senha.

| Usuário                    | Perfil             |
| -------------------------- | ------------------ |
| `admin@smartcampus.dev`    | `UNIVERSITY_ADMIN` |
| `projetos@smartcampus.dev` | `PROJECT_MANAGER`  |
| `acoes@smartcampus.dev`    | `ACTION_MANAGER`   |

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

O banco precisa estar com as tabelas criadas (`npm run prisma:deploy`, `npm run prisma:migrate` ou
`npm run db:push`). No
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
`slug` diferente cria uma universidade nova, com os próprios usuários, sem tocar nas existentes.

## Estrutura

```
prisma/
  schema.prisma          modelo de dados
  migrations/            migration inicial e a de movimentações e link do projeto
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
                         movements, dashboard, public, uploads
  ws/                    hub de canais e rota do WebSocket
  schemas/               schemas Zod compartilhados
```
