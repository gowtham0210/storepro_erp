import { z } from 'zod'
import { customerImportInputSchema, productImportInputSchema } from '@shared/schemas/import'
import type { ProductImportService } from '../../catalog/productImportService'
import type { CustomerImportService } from '../../customers/customerImportService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'import:products-template'
  | 'import:products-preview'
  | 'import:products-commit'
  | 'import:customers-template'
  | 'import:customers-preview'
  | 'import:customers-commit'

export function createImportHandlers(
  imports: ProductImportService,
  customerImports: CustomerImportService
): { [C in Channel]: HandlerDefinition<C> } {
  return {
    'import:products-template': {
      access: 'data.import',
      input: z.void(),
      handle: (_, { actor }) => imports.getTemplate(actor)
    },
    'import:products-preview': {
      access: 'data.import',
      input: productImportInputSchema,
      handle: (input, { actor }) => imports.preview(actor, input)
    },
    'import:products-commit': {
      access: 'data.import',
      input: productImportInputSchema,
      handle: (input, { actor }) => imports.commit(actor, input)
    },
    // M17-17: customers with their credit and opening balances.
    'import:customers-template': {
      access: 'data.import',
      input: z.void(),
      handle: (_, { actor }) => customerImports.getTemplate(actor)
    },
    'import:customers-preview': {
      access: 'data.import',
      input: customerImportInputSchema,
      handle: (input, { actor }) => customerImports.preview(actor, input)
    },
    'import:customers-commit': {
      access: 'data.import',
      input: customerImportInputSchema,
      handle: (input, { actor }) => customerImports.commit(actor, input)
    }
  }
}
