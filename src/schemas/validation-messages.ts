import type { ZodErrorMap } from 'zod'

const formatMessages: Record<string, string> = {
  datetime: 'Informe uma data e hora válidas.',
  email: 'Informe um e-mail válido.',
  url: 'Informe um link válido.',
  uuid: 'Informe um identificador válido.',
}

export const validationMessages: ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.received === 'undefined') return { message: 'Este campo é obrigatório.' }
      if (issue.expected === 'integer') return { message: 'Informe um número inteiro.' }
      if (issue.expected === 'number') return { message: 'Informe um número válido.' }
      return { message: 'O valor informado está no formato incorreto.' }
    case 'invalid_string':
      return {
        message:
          (typeof issue.validation === 'string' && formatMessages[issue.validation]) ||
          'O texto informado está no formato incorreto.',
      }
    case 'invalid_date':
      return { message: 'Informe uma data válida.' }
    case 'invalid_enum_value':
    case 'invalid_literal':
      return { message: 'Selecione uma das opções válidas.' }
    case 'too_small':
      if (issue.type === 'string')
        return { message: `Informe pelo menos ${issue.minimum} caracteres.` }
      if (issue.type === 'array') return { message: `Selecione pelo menos ${issue.minimum} itens.` }
      return {
        message: issue.inclusive
          ? `O valor deve ser maior ou igual a ${issue.minimum}.`
          : `O valor deve ser maior que ${issue.minimum}.`,
      }
    case 'too_big':
      if (issue.type === 'string') return { message: `Informe até ${issue.maximum} caracteres.` }
      if (issue.type === 'array') return { message: `Selecione até ${issue.maximum} itens.` }
      return {
        message: issue.inclusive
          ? `O valor deve ser menor ou igual a ${issue.maximum}.`
          : `O valor deve ser menor que ${issue.maximum}.`,
      }
    default:
      return { message: 'Revise o valor informado.' }
  }
}
