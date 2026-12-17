import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { LabelPrinterConfig, PrintLabelsInput } from '@shared/ipc/contract'
import {
  LABEL_FIELD_OPTIONS,
  LABEL_SIZES,
  MAX_LABELS,
  type LabelFields,
  type LabelSizeId
} from '@shared/labelSheet'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Button,
  DataTable,
  Dialog,
  Field,
  Select,
  Spinner,
  TextInput,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'

export interface PrintLabelDialogItem {
  variantId: number
  name: string
  detail?: string | undefined
  copies: number
}

interface LabelRowState {
  variantId: number
  name: string
  detail?: string | undefined
  initialCopies: number
  copiesText: string
  lastPositive: string
}

function parseCopies(text: string): number {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function initialRows(items: readonly PrintLabelDialogItem[]): LabelRowState[] {
  return items.map((item) => {
    const copies = Math.max(0, Math.trunc(item.copies))
    return {
      variantId: item.variantId,
      name: item.name,
      detail: item.detail,
      initialCopies: copies,
      copiesText: String(copies),
      lastPositive: copies > 0 ? String(copies) : '1'
    }
  })
}

function buildPayloadItems(
  rows: readonly LabelRowState[]
): { variantId: number; copies: number }[] {
  return rows
    .map((row) => ({ variantId: row.variantId, copies: parseCopies(row.copiesText) }))
    .filter((item) => item.copies > 0)
}

function clampStartAt(text: string, capacity: number): number {
  const parsed = Number.parseInt(text, 10)
  return Math.min(capacity, Math.max(1, Number.isFinite(parsed) ? parsed : 1))
}

/** Label preview and print dialog for a single item or a batch of items. */
export function PrintLabelsDialog({
  title,
  items,
  onClose
}: {
  title: string
  items: readonly PrintLabelDialogItem[]
  onClose: () => void
}): React.JSX.Element {
  const configQuery = useIpcQuery('printers:get-label-config')

  return (
    <Dialog open onClose={onClose} size="lg" title={title}>
      {configQuery.isError ? (
        <Alert tone="danger">{describeError(configQuery.error).message}</Alert>
      ) : !configQuery.data ? (
        <div className="py-8">
          <Spinner label="Loading label settings" />
        </div>
      ) : (
        <PrintLabelsForm config={configQuery.data} items={items} onClose={onClose} />
      )}
    </Dialog>
  )
}

function PrintLabelsForm({
  config,
  items,
  onClose
}: {
  config: LabelPrinterConfig
  items: readonly PrintLabelDialogItem[]
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const canEditSettings = useCan()('settings.edit')

  const [rows, setRows] = useState<LabelRowState[]>(() => initialRows(items))
  const [sizeId, setSizeId] = useState<LabelSizeId>(config.sizeId)
  const [startAtText, setStartAtText] = useState('1')
  const [fields, setFields] = useState<LabelFields>(() => ({ ...config.fields }))
  const [packedDate, setPackedDate] = useState('')
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const settledRows = useSettled(rows, 200)
  const settledPackedDate = useSettled(packedDate, 200)
  const settledStartAtText = useSettled(startAtText, 200)

  const isSingle = items.length === 1
  const singleRow = isSingle ? rows[0] : undefined
  const activeItems = buildPayloadItems(rows)
  const totalCopies = activeItems.reduce((sum, item) => sum + item.copies, 0)

  const selectedSize = LABEL_SIZES.find((entry) => entry.id === sizeId)
  const sheetCapacity = selectedSize?.sheet
    ? selectedSize.sheet.columns * selectedSize.sheet.rows
    : null

  const settledActiveItems = buildPayloadItems(settledRows)
  const settledTotalCopies = settledActiveItems.reduce((sum, item) => sum + item.copies, 0)
  const cleanSettledPackedDate =
    fields.packedDate && settledPackedDate.trim() ? settledPackedDate.trim() : null
  const settledStartAt =
    sheetCapacity !== null ? clampStartAt(settledStartAtText, sheetCapacity) : undefined

  const previewInput: PrintLabelsInput = {
    items: settledActiveItems,
    sizeId,
    fields,
    packedDate: cleanSettledPackedDate,
    ...(settledStartAt !== undefined ? { startAt: settledStartAt } : {})
  }

  const previewQuery = useQuery({
    queryKey: ['labels:preview', previewInput],
    queryFn: () => invoke('labels:preview', previewInput),
    enabled: settledTotalCopies > 0 && settledTotalCopies <= MAX_LABELS,
    placeholderData: keepPreviousData
  })

  const preview = previewQuery.data
  const previewSize =
    LABEL_SIZES.find((entry) => entry.id === (preview?.sizeId ?? sizeId)) ?? selectedSize
  // About the share of the label the barcode really takes, on a preview 20rem wide.
  const barcodeHeight = previewSize
    ? `${((20 * previewSize.heightMm) / previewSize.widthMm) * 0.28}rem`
    : '3.4rem'
  const aspectRatio = previewSize ? `${previewSize.widthMm} / ${previewSize.heightMm}` : '50 / 30'

  const updateRowCopies = (variantId: number, nextText: string): void => {
    setError(null)
    setRows((prev) =>
      prev.map((row) => {
        if (row.variantId !== variantId) return row
        const parsed = parseCopies(nextText)
        return {
          ...row,
          copiesText: nextText,
          lastPositive: parsed > 0 ? String(parsed) : row.lastPositive
        }
      })
    )
  }

  const toggleRow = (variantId: number, checked: boolean): void => {
    setError(null)
    setRows((prev) =>
      prev.map((row) => {
        if (row.variantId !== variantId) return row
        if (checked) {
          const restored = parseCopies(row.lastPositive) > 0 ? row.lastPositive : '1'
          return { ...row, copiesText: restored }
        }
        const current = parseCopies(row.copiesText)
        return {
          ...row,
          copiesText: '0',
          lastPositive: current > 0 ? String(current) : row.lastPositive
        }
      })
    )
  }

  const setAllToOne = (): void => {
    setError(null)
    setRows((prev) => prev.map((row) => ({ ...row, copiesText: '1', lastPositive: '1' })))
  }

  const resetToReceived = (): void => {
    setError(null)
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        copiesText: String(row.initialCopies),
        lastPositive: row.initialCopies > 0 ? String(row.initialCopies) : '1'
      }))
    )
  }

  const handleSizeChange = (nextSizeId: LabelSizeId): void => {
    setError(null)
    setSizeId(nextSizeId)
    const nextSize = LABEL_SIZES.find((entry) => entry.id === nextSizeId)
    if (nextSize?.sheet) {
      const nextCapacity = nextSize.sheet.columns * nextSize.sheet.rows
      const parsedStart = Number.parseInt(startAtText, 10)
      if (!Number.isFinite(parsedStart) || parsedStart < 1) {
        setStartAtText('1')
      } else if (parsedStart > nextCapacity) {
        setStartAtText(String(nextCapacity))
      }
    }
  }

  const handlePrint = async (): Promise<void> => {
    setError(null)
    if (totalCopies <= 0) {
      setError('Choose at least one label.')
      return
    }
    if (totalCopies > MAX_LABELS) {
      setError(`Print at most ${MAX_LABELS} labels at a time. You have ${totalCopies}.`)
      return
    }

    const startAt = sheetCapacity !== null ? clampStartAt(startAtText, sheetCapacity) : undefined
    const cleanPackedDate = fields.packedDate && packedDate.trim() ? packedDate.trim() : null

    setPrinting(true)
    try {
      const result = await invoke('labels:print', {
        items: activeItems,
        sizeId,
        fields,
        packedDate: cleanPackedDate,
        ...(startAt !== undefined ? { startAt } : {})
      })
      const count = result.labelCount ?? totalCopies
      const printer = result.printerName ?? 'printer'
      toast.success(`Sent ${count} ${count === 1 ? 'label' : 'labels'} to ${printer}.`)
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setPrinting(false)
    }
  }

  const columns: Column<LabelRowState>[] = [
    {
      id: 'print',
      header: 'Print',
      width: '3.5rem',
      align: 'center',
      cell: (row) => (
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-input"
          aria-label={`Print label for ${row.name}`}
          checked={parseCopies(row.copiesText) > 0}
          onChange={(event) => toggleRow(row.variantId, event.target.checked)}
        />
      )
    },
    {
      id: 'item',
      header: 'Item',
      cell: (row) => (
        <div>
          <div className="font-medium text-fg">{row.name}</div>
          {row.detail && <div className="text-xs text-fg-muted">{row.detail}</div>}
        </div>
      )
    },
    {
      id: 'copies',
      header: 'Labels',
      align: 'right',
      width: '7rem',
      cell: (row) => (
        <div className="ml-auto w-20">
          <TextInput
            type="number"
            min={0}
            max={MAX_LABELS}
            inputMode="numeric"
            aria-label={`Labels for ${row.name}`}
            value={row.copiesText}
            onChange={(event) => updateRowCopies(row.variantId, event.target.value)}
            className="h-8 text-right tabular"
          />
        </div>
      )
    }
  ]

  return (
    <form noValidate onSubmit={(event) => event.preventDefault()} className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      {!isSingle && (
        <section aria-label="Labels to print" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-fg">
              {totalCopies} {totalCopies === 1 ? 'label' : 'labels'}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={setAllToOne}>
                Set all to 1
              </Button>
              <Button size="sm" onClick={resetToReceived}>
                Back to received
              </Button>
            </div>
          </div>
          <DataTable
            caption="Labels to print"
            columns={columns}
            rows={rows}
            getRowId={(row) => row.variantId}
            density="compact"
            empty={
              <p className="px-4 py-6 text-center text-sm text-fg-muted">No items to print.</p>
            }
            className="max-h-60"
          />
        </section>
      )}

      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <div className="space-y-4">
          {isSingle && singleRow && (
            <Field label="Number of copies (1–500)">
              <TextInput
                type="number"
                min={1}
                max={MAX_LABELS}
                inputMode="numeric"
                value={singleRow.copiesText}
                onChange={(event) => updateRowCopies(singleRow.variantId, event.target.value)}
              />
            </Field>
          )}

          <Field label="Label size">
            <Select
              value={sizeId}
              onChange={(event) => handleSizeChange(event.target.value as LabelSizeId)}
              options={LABEL_SIZES.map((entry) => ({ value: entry.id, label: entry.name }))}
            />
          </Field>

          {sheetCapacity !== null && (
            <Field
              label="Start at label"
              hint="For a sheet that is partly used. Counted from the left, row by row."
            >
              <TextInput
                type="number"
                min={1}
                max={sheetCapacity}
                inputMode="numeric"
                value={startAtText}
                onChange={(event) => {
                  setError(null)
                  setStartAtText(event.target.value)
                }}
              />
            </Field>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-fg">Print on the label</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {LABEL_FIELD_OPTIONS.map(({ key, label }) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-sm text-fg">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-input"
                    checked={fields[key]}
                    onChange={(event) =>
                      setFields((prev) => ({ ...prev, [key]: event.target.checked }))
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {fields.packedDate && (
            <Field label="Packed on" hint="Optional">
              <TextInput
                value={packedDate}
                onChange={(event) => {
                  setError(null)
                  setPackedDate(event.target.value)
                }}
                placeholder="e.g. 2026-10-20"
                maxLength={30}
              />
            </Field>
          )}

          <p className="text-xs text-fg-muted">
            These choices are for this print only.{' '}
            {canEditSettings && (
              <>
                Change the usual size and printer in{' '}
                <Link
                  to="/settings"
                  onClick={onClose}
                  className="font-medium text-accent underline"
                >
                  Settings
                </Link>
                .
              </>
            )}
          </p>
        </div>

        <div className="space-y-3">
          {previewQuery.isError && (
            <Alert tone="danger">{describeError(previewQuery.error).message}</Alert>
          )}

          {previewQuery.isLoading ? (
            <div className="py-8">
              <Spinner label="Preparing label preview" />
            </div>
          ) : preview ? (
            <>
              <div
                aria-label="Price label preview"
                style={{
                  aspectRatio,
                  backgroundColor: '#ffffff',
                  color: '#000000'
                }}
                className="mx-auto flex w-full max-w-[20rem] flex-col justify-between overflow-hidden rounded-lg border-2 border-dashed border-input p-3 text-center shadow-xs"
              >
                <div className="flex min-h-0 flex-1 flex-col justify-center overflow-hidden">
                  {preview.first.storeText !== null && (
                    <div className="truncate text-[11px] font-semibold uppercase tracking-wider opacity-75">
                      {preview.first.storeText}
                    </div>
                  )}
                  <div className="truncate text-sm font-bold leading-tight">
                    {preview.first.title}
                  </div>
                  {(preview.first.priceText !== null || preview.first.mrpText !== null) && (
                    <div className="flex items-baseline justify-center gap-2">
                      {preview.first.priceText !== null && (
                        <span className="text-lg font-extrabold leading-tight">
                          {preview.first.priceText}
                        </span>
                      )}
                      {preview.first.mrpText !== null ? (
                        <span
                          className={`text-xs opacity-75 ${
                            preview.first.mrpStruck ? 'line-through' : ''
                          }`}
                        >
                          {preview.first.mrpText}
                        </span>
                      ) : (
                        preview.first.unitText && (
                          <span className="text-xs opacity-75">{preview.first.unitText}</span>
                        )
                      )}
                    </div>
                  )}
                  {preview.first.metaText !== null && (
                    <div className="truncate text-[11px] opacity-75">{preview.first.metaText}</div>
                  )}
                </div>
                <div className="shrink-0 pt-1">
                  <div
                    className="flex justify-center [&>svg]:h-full! [&>svg]:w-full"
                    style={{ height: barcodeHeight }}
                    // The app's content policy blocks style attributes; the classes above size it instead.
                    dangerouslySetInnerHTML={{
                      __html: preview.first.barcodeSvg.replace(/ style="[^"]*"/, '')
                    }}
                  />
                  <div className="truncate font-mono text-[11px] tracking-widest">
                    {preview.first.codeText}
                  </div>
                </div>
              </div>

              <p className="text-center text-sm text-fg-muted">
                {preview.labelCount} {preview.labelCount === 1 ? 'label' : 'labels'}
                {previewSize?.sheet
                  ? ` on ${preview.pageCount} ${preview.pageCount === 1 ? 'page' : 'pages'}`
                  : ''}
              </p>

              {preview.warnings.map((warning) => (
                <Alert key={warning} tone="warning">
                  {warning}
                </Alert>
              ))}
            </>
          ) : (
            <p className="py-8 text-center text-sm text-fg-muted">
              {totalCopies > MAX_LABELS
                ? `Print at most ${MAX_LABELS} labels at a time.`
                : 'Choose at least one label to preview.'}
            </p>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-3 border-t border-divider pt-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="button"
          variant="primary"
          icon={<Printer />}
          loading={printing}
          onClick={() => void handlePrint()}
        >
          {totalCopies > 1 ? `Print ${totalCopies} labels` : 'Print label'}
        </Button>
      </div>
    </form>
  )
}
