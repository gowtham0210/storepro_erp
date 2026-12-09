import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { IpcChannel, WarrantyClaim, WarrantyClaimStatus } from '@shared/ipc/contract'
import { formatStoreTime } from '@shared/storeTime'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { useManagerApproval } from '../auth/ManagerApproval'
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  Spinner,
  TextArea,
  TextInput,
  useConfirm,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { isUnsavedPdf, useInvoicePrinting } from '../printing/invoiceA4'
import { useStoreTimeZone } from '../store/storeContext'
import { claimStatusLabel, daysOpen, daysText, stepText } from './claimWords'
import { imeiWarningsFrom } from './serialEntry'

/** A step that needs a form: what it asks for and what its button says. */
type FormStep = 'send' | 'replace' | 'reject' | 'cancel'
/** A step that is one click. */
type QuickStep = 'repaired' | 'hand-back'

const NEXT: Record<WarrantyClaimStatus, readonly (FormStep | QuickStep)[]> = {
  OPEN: ['send', 'reject', 'cancel'],
  SENT: ['repaired', 'replace', 'reject'],
  REPAIRED: ['hand-back'],
  REPLACED: ['hand-back'],
  REJECTED: ['hand-back'],
  HANDED_BACK: [],
  CANCELLED: []
}

const BUTTON: Record<FormStep | QuickStep, string> = {
  send: 'Send to service centre',
  repaired: 'Record as repaired',
  replace: 'Record a new device',
  reject: 'Reject claim',
  'hand-back': 'Hand back to customer',
  cancel: 'Cancel claim'
}

/**
 * M25-15: one warranty claim, its steps, and the next steps it can take. Every step after
 * opening needs `warranty.manage`, so a cashier is asked for a manager's approval (D3).
 */
export function ClaimDialog({
  claimId,
  onClose
}: {
  claimId: number
  onClose: () => void
}): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const withApproval = useManagerApproval()
  const [form, setForm] = useState<FormStep | null>(null)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  // M25-21: the slip prints where bills print: on A4 when the A4 printer is the only printer.
  const a4 = useInvoicePrinting()
  const slipOnA4 = a4.enabled && a4.onlyPrinter
  const [error, setError] = useState<string | null>(null)
  const claim = useQuery({
    queryKey: ['warranty:get', claimId],
    queryFn: () => invoke('warranty:get', { claimId })
  })

  const refresh = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['warranty:get', claimId] }),
      queryClient.invalidateQueries({ queryKey: ['warranty:list'] }),
      queryClient.invalidateQueries({ queryKey: ['serials:lookup'] }),
      queryClient.invalidateQueries({ queryKey: ['reports:open-claims'] })
    ])
  }

  const quick = async (step: QuickStep): Promise<void> => {
    if (step === 'hand-back') {
      const ok = await confirm({
        title: 'Hand the device back?',
        description: 'This finishes the claim. Do it when the customer has the device in hand.',
        confirmLabel: 'Hand back'
      })
      if (!ok) return
    }
    setError(null)
    setBusy(true)
    try {
      const channel: IpcChannel = step === 'repaired' ? 'warranty:repaired' : 'warranty:hand-back'
      const done = await withApproval((overrideId) =>
        invoke(channel as 'warranty:repaired', {
          claimId,
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!done) return
      toast.success(step === 'repaired' ? 'Recorded as repaired.' : 'The claim is finished.')
      await refresh()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const printSlip = async (onA4: boolean): Promise<void> => {
    setPrinting(true)
    try {
      const result = await invoke(onA4 ? 'warranty:print-slip-a4' : 'warranty:print-slip', {
        claimId
      })
      if (isUnsavedPdf(result)) return
      toast.success('The claim slip was sent to the printer.')
    } catch (failure) {
      toast.error(`Could not print the claim slip: ${describeError(failure).message}`)
    } finally {
      setPrinting(false)
    }
  }

  const data = claim.data
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={data ? `Warranty claim ${data.claimNumber}` : 'Warranty claim'}
      closeOnBackdrop={form === null}
    >
      {claim.error ? (
        <Alert tone="danger">{describeError(claim.error).message}</Alert>
      ) : !data ? (
        <Spinner label="Loading the claim" />
      ) : (
        <div className="space-y-4" data-testid="claim-details">
          <ClaimSummary claim={data} timeZone={timeZone} readAt={claim.dataUpdatedAt} />
          <ol className="space-y-1 border-t border-divider pt-3 text-sm" aria-label="Claim steps">
            <li className="flex flex-wrap gap-x-3">
              <span className="text-fg-muted">{formatStoreTime(data.openedAt, timeZone)}</span>
              <span className="text-fg">Opened</span>
              <span className="text-fg-muted">
                by {data.openedByUserName}
                {data.approvedByUserName ? `, approved by ${data.approvedByUserName}` : ''}
              </span>
            </li>
            {data.steps.map((step) => (
              <li key={step.stepId} className="flex flex-wrap gap-x-3">
                <span className="text-fg-muted">{formatStoreTime(step.occurredAt, timeZone)}</span>
                <span className="text-fg">{stepText(step)}</span>
                <span className="text-fg-muted">
                  by {step.byUserName}
                  {step.approvedByUserName ? `, approved by ${step.approvedByUserName}` : ''}
                  {step.warrantyEndsOn
                    ? ` · warranty to ${formatBusinessDate(step.warrantyEndsOn)}`
                    : ''}
                  {step.note ? ` · ${step.note}` : ''}
                </span>
              </li>
            ))}
          </ol>

          {error && <Alert tone="danger">{error}</Alert>}
          {form ? (
            <StepForm
              claim={data}
              step={form}
              onCancel={() => setForm(null)}
              onDone={async (message) => {
                toast.success(message)
                setForm(null)
                await refresh()
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-2 border-t border-divider pt-3">
              {NEXT[data.status].map((step) => (
                <Button
                  key={step}
                  variant={step === 'reject' || step === 'cancel' ? 'secondary' : 'primary'}
                  disabled={busy}
                  onClick={() =>
                    step === 'repaired' || step === 'hand-back' ? void quick(step) : setForm(step)
                  }
                >
                  {BUTTON[step]}
                </Button>
              ))}
              <Button loading={printing} onClick={() => void printSlip(slipOnA4)}>
                Print claim slip
              </Button>
              {a4.enabled && !a4.onlyPrinter && (
                <Button disabled={printing} onClick={() => void printSlip(true)}>
                  Print slip on A4
                </Button>
              )}
              <Button onClick={onClose}>Close</Button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}

function ClaimSummary({
  claim,
  timeZone,
  readAt
}: {
  claim: WarrantyClaim
  timeZone: string
  /** When the claim was read: days open are counted up to then. */
  readAt: number
}): React.JSX.Element {
  const status = claimStatusLabel(claim.status)
  const days = daysOpen(claim, readAt)
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={status.tone}>{status.text}</Badge>
        {claim.outOfWarranty && <Badge tone="warning">Out of warranty</Badge>}
        <span className="text-fg-muted">
          {days === 0 ? 'Opened today' : `Open for ${daysText(days)}`}
        </span>
      </div>
      <div>
        <span className="font-semibold">
          {claim.productName}
          {claim.variantName ? ` ${claim.variantName}` : ''}
        </span>{' '}
        <span className="font-mono">
          {claim.serialPrimary}
          {claim.serialSecondary ? ` / ${claim.serialSecondary}` : ''}
        </span>
      </div>
      <div>
        Bought on <span className="font-mono">{claim.invoiceNumber}</span>
        {claim.customerName
          ? ` by ${claim.customerName}${claim.customerPhone ? ` (${claim.customerPhone})` : ''}`
          : ' (no customer on the bill)'}
        . Opened {formatStoreTime(claim.openedAt, timeZone, 'date')}.
      </div>
      <div>
        <span className="text-fg-muted">Problem:</span> {claim.problem}
      </div>
      {claim.reason && (
        <div>
          <span className="text-fg-muted">Why it was opened out of warranty:</span> {claim.reason}
        </div>
      )}
    </div>
  )
}

/** The form for a step that needs more than a click. */
function StepForm({
  claim,
  step,
  onCancel,
  onDone
}: {
  claim: WarrantyClaim
  step: FormStep
  onCancel: () => void
  onDone: (message: string) => Promise<void>
}): React.JSX.Element {
  const withApproval = useManagerApproval()
  const confirm = useConfirm()
  const [serviceCentre, setServiceCentre] = useState('')
  const [serialPrimary, setSerialPrimary] = useState('')
  const [serialSecondary, setSerialSecondary] = useState('')
  const [warrantyEndsOn, setWarrantyEndsOn] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const noteRequired = step === 'reject' || step === 'cancel'

  const send = (overrideId: string | undefined, confirmImeiWarnings: boolean) => {
    const common = {
      claimId: claim.claimId,
      ...(note.trim() === '' ? {} : { note: note.trim() }),
      ...(overrideId === undefined ? {} : { overrideId })
    }
    switch (step) {
      case 'send':
        return invoke('warranty:send', { ...common, serviceCentre })
      case 'replace':
        return invoke('warranty:replace', {
          ...common,
          serialPrimary,
          serialSecondary: serialSecondary.trim() === '' ? null : serialSecondary,
          ...(warrantyEndsOn === '' ? {} : { warrantyEndsOn }),
          ...(confirmImeiWarnings ? { confirmImeiWarnings: true } : {})
        })
      case 'reject':
        return invoke('warranty:reject', common)
      case 'cancel':
        return invoke('warranty:cancel', common)
    }
  }

  const submit = async (confirmImeiWarnings = false): Promise<void> => {
    setError(null)
    setFieldErrors({})
    setSaving(true)
    try {
      const done = await withApproval((overrideId) => send(overrideId, confirmImeiWarnings))
      if (!done) return
      await onDone(
        step === 'send'
          ? 'The claim is with the service centre.'
          : step === 'replace'
            ? 'The new device is recorded. Hand it to the customer.'
            : step === 'reject'
              ? 'The claim is rejected. Hand the device back.'
              : 'The claim is cancelled.'
      )
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setSaving(false)
        const keep = await confirm({
          title: 'Keep this IMEI number?',
          description: `${warnings.join('. ')}. It may have been typed wrongly. Keep it only if you have checked the number on the device.`,
          confirmLabel: 'Keep and save'
        })
        if (keep) await submit(true)
        return
      }
      const found = fieldErrorsFrom(failure)
      if (found) setFieldErrors(found)
      else setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      noValidate
      aria-label={BUTTON[step]}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      className="space-y-4 border-t border-divider pt-3"
    >
      {error && <Alert tone="danger">{error}</Alert>}
      {step === 'send' && (
        <Field label="Service centre" error={fieldErrors.serviceCentre} required>
          <TextInput
            value={serviceCentre}
            maxLength={120}
            autoFocus
            onChange={(event) => setServiceCentre(event.target.value)}
          />
        </Field>
      )}
      {step === 'replace' && (
        <>
          <p className="text-sm text-fg-muted">
            The new device from the service centre. It does not come from the shop&apos;s stock, and
            stock does not change.
          </p>
          <Field label="New serial number or IMEI" error={fieldErrors.serialPrimary} required>
            <TextInput
              value={serialPrimary}
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              onChange={(event) => setSerialPrimary(event.target.value)}
            />
          </Field>
          <Field
            label="Second IMEI (Dual-SIM phones)"
            hint="Leave empty if there is none."
            error={fieldErrors.serialSecondary}
          >
            <TextInput
              value={serialSecondary}
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setSerialSecondary(event.target.value)}
            />
          </Field>
          <Field
            label="New warranty end date"
            hint="Leave empty to keep the old device's end date. Fill it in only if the service centre gave a new warranty, and say why in the note."
            error={fieldErrors.warrantyEndsOn}
          >
            <TextInput
              type="date"
              value={warrantyEndsOn}
              onChange={(event) => setWarrantyEndsOn(event.target.value)}
            />
          </Field>
        </>
      )}
      <Field
        label={
          step === 'reject'
            ? 'Why is it rejected?'
            : step === 'cancel'
              ? 'Why is it cancelled?'
              : 'Note'
        }
        hint={noteRequired ? undefined : 'Optional.'}
        error={fieldErrors.note}
        required={noteRequired}
      >
        <TextArea
          value={note}
          rows={2}
          maxLength={500}
          autoFocus={step === 'reject' || step === 'cancel'}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      <div className="flex justify-end gap-3">
        <Button onClick={onCancel}>Back</Button>
        <Button
          type="submit"
          variant={step === 'reject' || step === 'cancel' ? 'danger' : 'primary'}
          loading={saving}
        >
          {BUTTON[step]}
        </Button>
      </div>
    </form>
  )
}
