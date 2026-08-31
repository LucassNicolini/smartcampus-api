import { z, type ZodTypeAny } from 'zod'

export const errorResponseSchema = z
  .object({
    code: z.string().describe('Identificador do erro, estável para tratamento no cliente'),
    message: z.string().describe('Mensagem legível do erro'),
    details: z.unknown().optional().describe('Detalhes adicionais, quando existirem'),
  })
  .describe('Formato padrão de erro da API')

export const paginationMetaSchema = z
  .object({
    page: z.number().int().describe('Página atual'),
    perPage: z.number().int().describe('Itens por página'),
    total: z.number().int().describe('Total de itens encontrados'),
    totalPages: z.number().int().describe('Total de páginas'),
  })
  .describe('Metadados de paginação')

export function collection<T extends ZodTypeAny>(item: T) {
  return z.object({ data: z.array(item) })
}

export function paginated<T extends ZodTypeAny>(item: T) {
  return z.object({ data: z.array(item), meta: paginationMetaSchema })
}

export const noContentSchema = z.null().describe('Sem conteúdo')

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 503

const errorDescriptions: Record<ErrorStatus, string> = {
  400: 'Requisição inválida',
  401: 'Token ausente, expirado ou inválido',
  403: 'Sem permissão para a operação ou recurso de outra universidade',
  404: 'Recurso não encontrado',
  409: 'Conflito com um registro existente',
  413: 'Arquivo maior que o limite permitido',
  422: 'Dados enviados não passaram na validação',
  429: 'Limite de requisições excedido',
  500: 'Erro interno inesperado',
  503: 'Recurso externo não configurado',
}

const describedErrors: Record<ErrorStatus, typeof errorResponseSchema> = {
  400: errorResponseSchema.describe(errorDescriptions[400]),
  401: errorResponseSchema.describe(errorDescriptions[401]),
  403: errorResponseSchema.describe(errorDescriptions[403]),
  404: errorResponseSchema.describe(errorDescriptions[404]),
  409: errorResponseSchema.describe(errorDescriptions[409]),
  413: errorResponseSchema.describe(errorDescriptions[413]),
  422: errorResponseSchema.describe(errorDescriptions[422]),
  429: errorResponseSchema.describe(errorDescriptions[429]),
  500: errorResponseSchema.describe(errorDescriptions[500]),
  503: errorResponseSchema.describe(errorDescriptions[503]),
}

export const errorComponentSchemas: Record<string, ZodTypeAny> = {
  BadRequestError: describedErrors[400],
  UnauthorizedError: describedErrors[401],
  ForbiddenError: describedErrors[403],
  NotFoundError: describedErrors[404],
  ConflictError: describedErrors[409],
  PayloadTooLargeError: describedErrors[413],
  ValidationError: describedErrors[422],
  RateLimitError: describedErrors[429],
  InternalServerError: describedErrors[500],
  ServiceUnavailableError: describedErrors[503],
}

export function errorResponses<Statuses extends ErrorStatus[]>(
  ...statuses: Statuses
): { [Status in Statuses[number]]: typeof errorResponseSchema } {
  const responses: Record<number, ZodTypeAny> = {}

  for (const status of statuses) {
    responses[status] = describedErrors[status]
  }

  return responses as { [Status in Statuses[number]]: typeof errorResponseSchema }
}

export const authErrors = errorResponses(401, 429)

export const tenantErrors = errorResponses(401, 403, 429)

export const tenantResourceErrors = errorResponses(401, 403, 404, 429)
