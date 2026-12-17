import type {
  CategorySummary,
  ProductFieldInfo,
  TaxClassSummary,
  UnitInfo
} from '@shared/ipc/contract'
import { formatRate } from '@shared/tax'
import {
  Field,
  FieldError,
  NumberInput,
  RadioGroup,
  Select,
  TextArea,
  TextInput
} from '../components/ui'
import type { FieldBinding } from '../forms/useForm'
import { useStore } from '../store/storeContext'

/** The parts of useForm the fields need, whatever the form's schema. */
export interface FormLike {
  values: Record<string, unknown>
  errors: Record<string, string>
  field: (name: string) => FieldBinding
  setValue: (name: string, value: unknown) => void
}

export function numberField(form: FormLike, name: string) {
  const { value, onChange, ...rest } = form.field(name)
  return { ...rest, value, onValueChange: (next: string) => onChange({ target: { value: next } }) }
}

export function taxClassLabel(taxClass: TaxClassSummary): string {
  const rate = formatRate(taxClass.rateBp)
  const cess = taxClass.cessRateBp > 0 ? ` + ${formatRate(taxClass.cessRateBp)} cess` : ''
  return taxClass.name.includes(rate) && !cess ? taxClass.name : `${taxClass.name} (${rate}${cess})`
}

/** What applies to every pack size of the product. */
export function ProductFields({
  form,
  categories,
  taxClasses,
  fields,
  current
}: {
  form: FormLike
  categories: readonly CategorySummary[]
  taxClasses: readonly TaxClassSummary[]
  fields?: readonly ProductFieldInfo[] | undefined
  /** The product's saved category and tax class, offered even if archived. */
  current?: { categoryId: number | null; taxClassId: number }
}): React.JSX.Element {
  const categoryOptions = categories
    .filter((c) => c.active || c.categoryId === current?.categoryId)
    .map((c) => ({
      value: String(c.categoryId),
      label: c.active ? c.name : `${c.name} (archived)`
    }))
  const taxOptions = taxClasses
    .filter((t) => t.active || t.taxClassId === current?.taxClassId)
    .map((t) => ({
      value: String(t.taxClassId),
      label: t.active ? taxClassLabel(t) : `${taxClassLabel(t)} (archived)`
    }))
  const activeFields = (fields ?? []).filter((f) => f.active)
  const customValues = (form.values['customValues'] as Record<string, string> | undefined) ?? {}
  const customError = form.errors['customValues']
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Product name" required error={form.errors['name']} className="sm:col-span-2">
        <TextInput {...form.field('name')} autoFocus />
      </Field>
      <Field label="Category" error={form.errors['categoryId']}>
        <Select {...form.field('categoryId')} placeholder="No category" options={categoryOptions} />
      </Field>
      <Field
        label="Tax rate"
        required
        hint="GST charged on this product."
        error={form.errors['taxClassId']}
      >
        <Select
          {...form.field('taxClassId')}
          placeholder="Choose a tax rate"
          options={taxOptions}
        />
      </Field>
      <Field
        label="HSN code"
        hint="4, 6 or 8 digits, printed on GST invoices."
        error={form.errors['hsnCode']}
      >
        <TextInput {...form.field('hsnCode')} inputMode="numeric" spellCheck={false} />
      </Field>
      <RadioGroup
        legend="Stock"
        name="tracksInventory"
        inline
        value={String(form.values['tracksInventory'] ?? 'yes')}
        onChange={(answer) => form.setValue('tracksInventory', answer)}
        error={form.errors['tracksInventory']}
        options={[
          { value: 'yes', label: 'Track stock' },
          { value: 'no', label: "Don't track", description: 'Services, carry bags' }
        ]}
      />
      <RadioGroup
        legend="Returns"
        name="returnable"
        inline
        value={String(form.values['returnable'] ?? 'yes')}
        onChange={(answer) => form.setValue('returnable', answer)}
        error={form.errors['returnable']}
        options={[
          { value: 'yes', label: 'Can be returned' },
          { value: 'no', label: 'Cannot be returned', description: 'Cut, made to order or opened' }
        ]}
      />
      {activeFields.length > 0 ? (
        <div className="sm:col-span-2 space-y-3 border-t border-divider pt-4">
          <h4 className="text-sm font-semibold text-fg-muted">Your own fields</h4>
          {customError && <FieldError>{customError}</FieldError>}
          <div className="grid gap-4 sm:grid-cols-2">
            {activeFields.map((field) => {
              const key = String(field.productFieldId)
              return (
                <Field
                  key={field.productFieldId}
                  label={field.name}
                  error={form.errors[`customValues.${key}`]}
                >
                  <TextInput
                    name={`customValues.${key}`}
                    value={customValues[key] ?? ''}
                    maxLength={80}
                    onChange={(event) =>
                      form.setValue('customValues', {
                        ...customValues,
                        [key]: event.target.value
                      })
                    }
                  />
                </Field>
              )
            })}
          </div>
        </div>
      ) : (
        customError && (
          <div className="sm:col-span-2">
            <FieldError>{customError}</FieldError>
          </div>
        )
      )}
    </div>
  )
}

/** One pack size: its unit, prices, codes and low-stock level. */
export function VariantFields({
  form,
  units,
  unitLocked,
  showName = true,
  linkedStockName
}: {
  form: FormLike
  units: readonly UnitInfo[]
  /** The item has history, so its unit can't change. */
  unitLocked?: boolean
  showName?: boolean
  /** When set, this pack shares stock with a smaller pack and the low-stock level is set there. */
  linkedStockName?: string | undefined
}): React.JSX.Element {
  const { symbol, minorUnits: decimals } = useStore().currency
  const unit = units.find((u) => u.unitCode === form.values['unitCode'])
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {showName && (
        <Field
          label="Pack size"
          hint="E.g. 500 g or 1 kg. Leave empty if the product has only one."
          error={form.errors['variantName']}
        >
          <TextInput {...form.field('variantName')} />
        </Field>
      )}
      <Field
        label="Unit"
        required
        hint={unitLocked ? "Can't change after the item has been sold or stocked." : undefined}
        error={form.errors['unitCode']}
      >
        <Select
          {...form.field('unitCode')}
          disabled={unitLocked}
          options={units.map((u) => ({
            value: u.unitCode,
            label: `${u.name} (${u.unitCode})${u.allowsFraction ? ', sold in fractions' : ''}`
          }))}
        />
      </Field>
      <Field
        label="Selling price"
        required
        hint={unit ? `Per ${unit.unitCode}.` : undefined}
        error={form.errors['sellingPriceMinor']}
      >
        <NumberInput
          {...numberField(form, 'sellingPriceMinor')}
          decimals={decimals}
          prefix={symbol}
        />
      </Field>
      <Field
        label="MRP"
        hint="Printed maximum retail price, if any."
        error={form.errors['mrpMinor']}
      >
        <NumberInput {...numberField(form, 'mrpMinor')} decimals={decimals} prefix={symbol} />
      </Field>
      <Field
        label="Cost price"
        hint="What you pay the supplier, for margins."
        error={form.errors['costPriceMinor']}
      >
        <NumberInput {...numberField(form, 'costPriceMinor')} decimals={decimals} prefix={symbol} />
      </Field>
      {linkedStockName !== undefined ? (
        <p className="flex items-center text-sm text-fg-muted">
          The low-stock level is set on {linkedStockName}.
        </p>
      ) : (
        <Field
          label="Low-stock level"
          hint="Listed as low on stock at or below this."
          error={form.errors['reorderLevelMilli']}
        >
          <NumberInput
            {...numberField(form, 'reorderLevelMilli')}
            decimals={unit?.allowsFraction ? 3 : 0}
            {...(unit ? { suffix: unit.unitCode } : {})}
          />
        </Field>
      )}
      <Field
        label="Location"
        hint='Where it is kept, e.g. "Rack A3".'
        error={form.errors['location']}
      >
        <TextInput {...form.field('location')} maxLength={60} />
      </Field>
      <Field
        label="Barcodes"
        hint="Scan or type each one; separate several with commas."
        error={form.errors['barcodes']}
        className="sm:col-span-2"
      >
        <TextArea {...form.field('barcodes')} rows={2} spellCheck={false} />
      </Field>
      <Field
        label="SKU"
        hint="Your own item code. Leave empty and StorePro assigns one."
        error={form.errors['sku']}
      >
        <TextInput {...form.field('sku')} spellCheck={false} />
      </Field>
    </div>
  )
}
