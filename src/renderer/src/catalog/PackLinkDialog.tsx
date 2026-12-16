import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import type { ProductDetail, UnitInfo, VariantDetail } from '@shared/ipc/contract'
import { piecesForPacks } from '@shared/packs'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { quantity } from '@shared/validation'
import {
  Alert,
  Button,
  Dialog,
  Field,
  NumberInput,
  Select,
  useConfirm,
  useToast
} from '../components/ui'
import { useForm } from '../forms/useForm'
import { refreshInventory } from '../inventory/InventoryDialogs'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { refreshProducts } from './ProductDialog'
import { numberField, type FormLike } from './ProductFields'

const MAX_FACTOR_MILLI = 100_000_000

function parseFactor(
  text: string,
  allowsFraction: boolean
): { ok: true; factorMilli: number } | { ok: false; error: string } {
  const result = quantity('how many', { allowsFraction }).safeParse(text)
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? 'Enter a valid number' }
  }
  if (result.data > MAX_FACTOR_MILLI) {
    return { ok: false, error: 'Enter 100000 or less' }
  }
  if (!allowsFraction && result.data < 2 * QUANTITY_SCALE) {
    return { ok: false, error: 'Enter a whole number of 2 or more' }
  }
  return { ok: true, factorMilli: result.data }
}

/** Link a larger pack size to a smaller pack size of the same product, change its rate, or unlink it. */
export function PackLinkDialog({
  product,
  variant,
  units,
  onClose
}: {
  product: ProductDetail
  variant: VariantDetail
  units: readonly UnitInfo[]
  onClose: () => void
}): React.JSX.Element {
  const packName = variant.variantName ?? 'Standard'
  const packUnit = units.find((u) => u.unitCode === variant.unitCode)

  if (packUnit?.allowsFraction) {
    return (
      <Dialog open onClose={onClose} size="md" title={`Link ${packName}`} closeOnBackdrop={false}>
        <div className="space-y-4">
          <Alert tone="warning">
            Boxes are sold in whole numbers. Edit this pack size and choose a unit such as Box or
            Pack first.
          </Alert>
          <div className="flex justify-end">
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      </Dialog>
    )
  }

  return <PackLinkForm product={product} variant={variant} units={units} onClose={onClose} />
}

function PackLinkForm({
  product,
  variant,
  units,
  onClose
}: {
  product: ProductDetail
  variant: VariantDetail
  units: readonly UnitInfo[]
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [error, setError] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState(false)

  const packName = variant.variantName ?? 'Standard'
  const existingLink = variant.packLink ?? null
  const isLinked = existingLink !== null

  const targetVariants = isLinked
    ? product.variants.filter((other) => other.variantId === existingLink.stockVariantId)
    : product.variants.filter(
        (other) => other.variantId !== variant.variantId && other.active && !other.packLink
      )

  const schema = z
    .object({
      stockVariantId: z.string().min(1, 'Choose a smaller pack').transform(Number),
      factorMilli: z.string()
    })
    .transform((values, ctx) => {
      const target = product.variants.find((v) => v.variantId === values.stockVariantId)
      const targetUnit = target ? units.find((u) => u.unitCode === target.unitCode) : undefined
      const parsed = parseFactor(values.factorMilli, targetUnit?.allowsFraction ?? false)
      if (!parsed.ok) {
        ctx.addIssue({ code: 'custom', path: ['factorMilli'], message: parsed.error })
        return z.NEVER
      }
      return { stockVariantId: values.stockVariantId, factorMilli: parsed.factorMilli }
    })

  const form = useForm({
    schema,
    initialValues: {
      stockVariantId: existingLink
        ? String(existingLink.stockVariantId)
        : targetVariants[0]
          ? String(targetVariants[0].variantId)
          : '',
      factorMilli: existingLink ? formatQuantity(existingLink.factorMilli) : ''
    },
    onSubmit: async (values) => {
      setError(null)
      try {
        await invoke('products:link-pack', {
          variantId: variant.variantId,
          stockVariantId: values.stockVariantId,
          factorMilli: values.factorMilli
        })
        const target = product.variants.find((v) => v.variantId === values.stockVariantId)
        const targetName = target?.variantName ?? 'Standard'
        toast.success(isLinked ? 'Link changed.' : `${packName} is now linked to ${targetName}.`)
        await Promise.all([refreshProducts(queryClient), refreshInventory(queryClient)])
        onClose()
      } catch (failure) {
        const fieldErrors = fieldErrorsFrom(failure)
        const hasFormFieldError =
          fieldErrors !== null && ('factorMilli' in fieldErrors || 'stockVariantId' in fieldErrors)
        if (hasFormFieldError && form.applyServerError(failure)) return
        setError(describeError(failure).message)
      }
    }
  })

  const selectedTarget = product.variants.find(
    (v) => v.variantId === Number(form.values.stockVariantId)
  )
  const selectedUnit = selectedTarget
    ? units.find((u) => u.unitCode === selectedTarget.unitCode)
    : undefined
  const parsedPreview = parseFactor(form.values.factorMilli, selectedUnit?.allowsFraction ?? false)
  const ownMilli = variant.onHandMilli ?? 0
  const hasOwnStock = ownMilli !== 0

  const handleUnlink = async (): Promise<void> => {
    const presentStockName = selectedTarget?.variantName ?? 'Standard'
    const ok = await confirm({
      title: 'Remove the link?',
      description: `The stock stays with ${presentStockName}. ${packName} starts again with no stock of its own.`,
      confirmLabel: 'Remove link',
      tone: 'danger'
    })
    if (!ok) return
    setError(null)
    setUnlinking(true)
    try {
      await invoke('products:unlink-pack', { variantId: variant.variantId })
      toast.success('Link removed.')
      await Promise.all([refreshProducts(queryClient), refreshInventory(queryClient)])
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setUnlinking(false)
    }
  }

  return (
    <Dialog open onClose={onClose} size="md" title={`Link ${packName}`} closeOnBackdrop={false}>
      <form noValidate onSubmit={(event) => void form.handleSubmit(event)} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <p className="text-fg-muted">
          Buy in boxes and sell in pieces. Both use one stock, kept in the smaller pack.
        </p>
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[auto_8rem_1fr]">
          <span className="text-base font-medium whitespace-nowrap sm:pt-8">
            1 {packName} contains
          </span>
          <Field label="How many" error={form.errors['factorMilli']}>
            <NumberInput
              {...numberField(form as unknown as FormLike, 'factorMilli')}
              decimals={3}
              autoFocus
            />
          </Field>
          <Field label="Smaller pack" error={form.errors['stockVariantId']}>
            <Select
              {...form.field('stockVariantId')}
              onChange={(event) => {
                form.setValue('stockVariantId', event.target.value)
                if (form.errors['factorMilli']) {
                  form.setValue('factorMilli', form.values.factorMilli)
                }
              }}
              disabled={isLinked}
              options={targetVariants.map((other) => ({
                value: String(other.variantId),
                label: `${other.variantName ?? 'Standard'} (${other.unitCode})`
              }))}
            />
          </Field>
        </div>

        {!isLinked && hasOwnStock && parsedPreview.ok && selectedTarget && (
          <Alert tone="info" title="Stock after linking">
            {formatQuantity(ownMilli)} {variant.unitCode} {ownMilli === 1000 ? 'becomes' : 'become'}{' '}
            {formatQuantity(piecesForPacks(ownMilli, parsedPreview.factorMilli))}{' '}
            {selectedTarget.unitCode}. {selectedTarget.variantName ?? 'Standard'} goes from{' '}
            {formatQuantity(selectedTarget.onHandMilli ?? 0)} to{' '}
            {formatQuantity(
              (selectedTarget.onHandMilli ?? 0) +
                piecesForPacks(ownMilli, parsedPreview.factorMilli)
            )}{' '}
            {selectedTarget.unitCode}.
          </Alert>
        )}

        {!isLinked && !hasOwnStock && (
          <Alert tone="info">{packName} has no stock now, so nothing is moved.</Alert>
        )}

        {isLinked && (
          <Alert tone="info">
            New bills and purchases use the new number. Old bills keep the number they were made
            with. The pieces in stock do not change.
          </Alert>
        )}

        <p className="text-sm text-fg-muted">
          Cost prices follow: a change in one updates the other.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div>
            {isLinked && (
              <Button
                variant="ghost"
                className="text-danger hover:bg-danger-soft"
                disabled={form.submitting || unlinking}
                loading={unlinking}
                onClick={() => void handleUnlink()}
              >
                Remove link
              </Button>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button onClick={onClose} disabled={form.submitting || unlinking}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={form.submitting} disabled={unlinking}>
              {isLinked ? 'Save' : 'Link packs'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
