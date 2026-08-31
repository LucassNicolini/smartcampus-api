import type { FastifyDynamicSwaggerOptions } from '@fastify/swagger'
import type { FastifySwaggerUiOptions } from '@fastify/swagger-ui'
import { env } from '../env.js'

export const openApiTags = [
  { name: 'health', description: 'Estado da API e do banco de dados' },
  { name: 'auth', description: 'Login por e-mail e senha, perfil da sessão e troca de senha' },
  {
    name: 'universities',
    description:
      'Cadastro e configuração das universidades. Cada universidade é um tenant isolado, com o próprio logo e a imagem do mapa do campus.',
  },
  { name: 'users', description: 'Equipe com acesso ao Smart Campus da universidade' },
  {
    name: 'categories',
    description:
      'As 17 categorias dos Objetivos de Desenvolvimento Sustentável (padrão do sistema) e as categorias próprias da universidade.',
  },
  {
    name: 'metrics',
    description:
      'Catálogo de tipos de medição da universidade e a configuração das medições de cada atividade.',
  },
  {
    name: 'activities',
    description:
      'Projetos (registros contínuos) e ações (acontecimentos pontuais), com pin no mapa do campus, categorias e medições.',
  },
  { name: 'records', description: 'Registros das medições lançados pela equipe' },
  {
    name: 'ingest',
    description: 'Envio de medições por dispositivos IoT usando token de ingestão',
  },
  { name: 'dashboard', description: 'Indicadores consolidados da universidade' },
  { name: 'uploads', description: 'URLs pré-assinadas para enviar imagens ao bucket R2' },
  { name: 'ingest-tokens', description: 'Tokens dos dispositivos que enviam medições' },
  {
    name: 'public',
    description:
      'Rotas abertas usadas pelo mapa público e pelo dashboard público das atividades. Devolvem apenas atividades com isPublic = true e status diferente de DRAFT.',
  },
]

const description = `
API multi-tenant do Smart Campus: projetos e ações de sustentabilidade em campi universitários.

## Autenticação

1. \`POST /api/v1/auth/login\` com e-mail e senha devolve um JWT e o campo \`expiresAt\`.
2. Envie o token em todas as rotas protegidas: \`Authorization: Bearer <token>\`.
3. No Swagger UI use o botão **Authorize** e informe apenas o token.

O token **expira à meia-noite do dia em que foi criado**, no fuso da universidade do usuário
(\`University.timezone\`, ou \`DEFAULT_TIMEZONE\` quando o usuário não tem universidade). Depois
disso as rotas protegidas devolvem \`401\` e é preciso entrar novamente.

Dispositivos IoT não usam JWT: eles enviam o token de ingestão no header \`x-api-key\`
(formato \`sc_<prefixo>_<segredo>\`), criado em \`POST /api/v1/ingest-tokens\`.

## Isolamento entre universidades

A universidade sempre vem do token da sessão, nunca de um parâmetro do cliente. Toda consulta e
gravação é filtrada por ela, inclusive nas sub-rotas de medições e registros. Um
\`SUPER_ADMIN\` (sem universidade) pode escolher o tenant enviando o header \`x-university-id\`.

## Perfis de acesso

| Perfil | Pode |
| --- | --- |
| \`UNIVERSITY_ADMIN\` | Configurar a universidade, usuários, categorias, atividades e tokens |
| \`ACTION_MANAGER\` | Gerenciar as **ações** da universidade (e os registros delas) |
| \`PROJECT_MANAGER\` | Gerenciar os **projetos** da universidade (e os registros deles) |
| \`SUPER_ADMIN\` | Criar universidades e atuar em qualquer tenant |

O seed cria um usuário de cada um dos três primeiros perfis para a universidade que ele mesmo
cadastra. A leitura é liberada para os três; a diferença está na escrita: um \`ACTION_MANAGER\`
só cria e altera atividades do tipo \`ACTION\` (com os registros e as medições delas), e um
\`PROJECT_MANAGER\` só as do tipo \`PROJECT\`. O \`SUPER_ADMIN\` continua existindo para operar
várias universidades, mas nenhum usuário desse tipo é criado automaticamente.

## Rate limit

Limite global de ${env.RATE_LIMIT_MAX} requisições por ${env.RATE_LIMIT_WINDOW}, com chave por
token/api-key e, na ausência deles, por IP. Rotas sensíveis têm limites próprios (login 10/min,
troca de senha 5/5min, upload 60/min, registros manuais 600/min, ingestão IoT 1200/min,
rotas públicas 120–240/min). Ao exceder, a resposta é \`429\` com o código
\`RATE_LIMIT_EXCEEDED\`.

## Tempo real (WebSocket)

O WebSocket fica fora do OpenAPI, em \`ws://localhost:${env.PORT}/ws\`. Assine por query string
(\`?universitySlug=...&activitySlug=...\`, ou \`?universityId=...&token=<jwt>\`) ou enviando
\`{ "type": "subscribe", "activityId": "<uuid>" }\`. O canal \`activity:<id>\` é liberado sem token
quando a atividade é pública; \`university:<id>\` exige JWT da própria universidade. Cada registro
gravado publica \`record.created\`, o que permite atualizar os dashboards sem reload.

## Erros

Todas as respostas de erro seguem o mesmo formato:

\`\`\`json
{ "code": "NOT_FOUND", "message": "Activity not found" }
\`\`\`
`.trim()

export const swaggerOptions: FastifyDynamicSwaggerOptions = {
  openapi: {
    openapi: '3.1.0',
    info: {
      title: 'Smart Campus API',
      description,
      version: '0.1.0',
      contact: { name: 'Smart Campus', url: 'https://github.com/LucassNicolini/smartcampus-api' },
      license: { name: 'MIT' },
    },
    servers: [
      { url: `http://localhost:${env.PORT}`, description: 'Ambiente local' },
      { url: 'https://api.smartcampus.example', description: 'Produção' },
    ],
    tags: openApiTags,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'JWT devolvido por POST /api/v1/auth/login',
        },
        ingestKey: {
          type: 'apiKey',
          name: 'x-api-key',
          in: 'header',
          description: 'Token de ingestão no formato sc_<prefixo>_<segredo>',
        },
      },
    },
    externalDocs: {
      url: 'https://github.com/LucassNicolini/smartcampus-api#readme',
      description: 'README do projeto',
    },
  },
}

export const swaggerUiOptions: FastifySwaggerUiOptions = {
  routePrefix: '/docs',
  uiConfig: {
    docExpansion: 'list',
    deepLinking: true,
    displayRequestDuration: true,
    persistAuthorization: true,
    tryItOutEnabled: true,
    filter: true,
  },
  staticCSP: true,
}
