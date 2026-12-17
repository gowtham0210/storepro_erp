import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  GST_INVOICE_NUMBER_MAX,
  SERIES_MIN_DIGITS,
  SERIES_PREFIX_MAX,
  invoiceNumberLength,
  type InvoiceSeries
} from '@shared/invoiceSeries'
import { Alert, Badge, Button, Card, Field, Spinner, TextInput, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

const GST_YEARLY_PREFIX_MAX =
  GST_INVOICE_NUMBER_MAX - invoiceNumberLength('', SERIES_MIN_DIGITS, true)

/**
 * Phase E, M13-07: the invoice number series. The standard series is the shop's invoice prefix (set
 * under the store details). Others, such as EXP or B2B, can be added and picked on each bill. Any series
 * can start again at 1 each financial year; its numbers then carry the year.
 */
export function InvoiceSeriesSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const series = useIpcQuery('sales:list-series')
  const [prefix, setPrefix] = useState('')
  const [yearly, setYearly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [prefixError, setPrefixError] = useState<string | undefined>()

  const done = (saved: InvoiceSeries[], message: string): void => {
    queryClient.setQueryData(['sales:list-series'], saved)
    toast.success(message)
  }

  const run = async (work: () => Promise<void>, prefixOnField = false): Promise<void> => {
    setError(null)
    setPrefixError(undefined)
    setBusy(true)
    try {
      await work()
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      const firstFieldError = fields ? Object.values(fields)[0] : undefined
      if (prefixOnField && fields?.['prefix']) setPrefixError(fields['prefix'])
      else setError(firstFieldError ?? describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Invoice number series">
      <p className="text-sm text-fg-muted">
        The standard series is your invoice prefix. Add others, for example EXP for exports, and
        pick one on the bill. A series that starts again each financial year (1 April) puts the year
        in its numbers, such as EXP26-27-000001.
      </p>
      {error && (
        <div className="mt-2">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {series.error ? (
        <Alert tone="danger">{describeError(series.error).message}</Alert>
      ) : !series.data ? (
        <Spinner label="Loading the number series" />
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {series.data.map((s) => (
            <li key={s.seriesId ?? 'standard'} className="py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-fg">{s.prefix}</span>{' '}
                  {s.isStandard && <Badge tone="neutral">Standard</Badge>}{' '}
                  {!s.active && <Badge tone="warning">Switched off</Badge>}
                  <div className="text-fg-muted">
                    Next: {s.nextNumberText}
                    {s.resetsYearly ? ' · starts again each financial year' : ''}
                  </div>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-label={`${s.resetsYearly ? 'Stop restarting' : 'Restart each year'}: ${s.prefix}`}
                      onClick={() =>
                        void run(async () => {
                          const saved = s.isStandard
                            ? await invoke('sales:set-standard-yearly', {
                                resetsYearly: !s.resetsYearly
                              })
                            : await invoke('sales:save-series', {
                                seriesId: s.seriesId ?? 0,
                                prefix: s.prefix,
                                resetsYearly: !s.resetsYearly,
                                active: s.active
                              })
                          done(saved, 'Number series saved.')
                        })
                      }
                    >
                      {s.resetsYearly ? 'Stop restarting each year' : 'Restart each year'}
                    </Button>
                    {!s.isStandard && (
                      <Button
                        size="sm"
                        disabled={busy}
                        aria-label={`${s.active ? 'Switch off' : 'Switch on'} ${s.prefix}`}
                        onClick={() =>
                          void run(async () => {
                            const saved = await invoke('sales:save-series', {
                              seriesId: s.seriesId ?? 0,
                              prefix: s.prefix,
                              resetsYearly: s.resetsYearly,
                              active: !s.active
                            })
                            done(saved, 'Number series saved.')
                          })
                        }
                      >
                        {s.active ? 'Switch off' : 'Switch on'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {s.tooLongForGst && s.active && (
                <Alert tone="warning" className="mt-2">
                  {s.isStandard
                    ? 'These invoice numbers are longer than the 16 characters GST allows. Stop the yearly restart, or use a shorter invoice prefix in the store details.'
                    : 'These invoice numbers are longer than the 16 characters GST allows. Add a series with a shorter prefix and switch this one off.'}
                </Alert>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          className="mt-3 flex flex-wrap items-end gap-3 border-t border-border pt-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const saved = await invoke('sales:save-series', {
                prefix,
                resetsYearly: yearly,
                active: true
              })
              setPrefix('')
              setYearly(false)
              done(saved, 'Number series added.')
            }, true)
          }}
        >
          <Field
            label="New series prefix"
            error={prefixError}
            hint={
              yearly
                ? `With the year added, GST shops can use up to ${GST_YEARLY_PREFIX_MAX} letters or numbers.`
                : `Up to ${SERIES_PREFIX_MAX} letters or numbers.`
            }
          >
            <TextInput
              value={prefix}
              maxLength={SERIES_PREFIX_MAX}
              onChange={(event) => setPrefix(event.target.value.toUpperCase())}
            />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />
            Start again each financial year
          </label>
          <Button type="submit" variant="primary" disabled={busy || prefix.trim() === ''}>
            Add series
          </Button>
        </form>
      )}
    </Card>
  )
}
