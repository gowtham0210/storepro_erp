import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { MessageTemplates } from '@shared/ipc/contract'
import {
  DEFAULT_TEMPLATES,
  SHARE_TYPES,
  SHARE_TYPE_LABELS,
  TEMPLATE_VARIABLES
} from '@shared/messageTemplates'
import { Alert, Button, Card, Field, Spinner, TextArea, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

/** Phase D, M33-03: the message that goes with each kind of document when it is shared. */
export function MessageTemplatesSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const templates = useIpcQuery('share:get-templates')
  return (
    <Card title="Messages sent with documents">
      {templates.error ? (
        <Alert tone="danger">{describeError(templates.error).message}</Alert>
      ) : !templates.data ? (
        <Spinner label="Loading the messages" />
      ) : (
        <TemplatesForm
          key={JSON.stringify(templates.data)}
          current={templates.data}
          canEdit={canEdit}
        />
      )}
    </Card>
  )
}

function TemplatesForm({
  current,
  canEdit
}: {
  current: MessageTemplates
  canEdit: boolean
}): React.JSX.Element {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [values, setValues] = useState<MessageTemplates>(current)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const changed = SHARE_TYPES.some((type) => values[type] !== current[type])

  const save = async (): Promise<void> => {
    setBusy(true)
    setErrors({})
    try {
      await invoke('share:set-templates', values)
      toast.success('The messages were saved.')
      await queryClient.invalidateQueries({ queryKey: ['share:get-templates'] })
      await queryClient.invalidateQueries({ queryKey: ['share:compose'] })
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) setErrors(fields)
      else toast.error(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      className="space-y-4"
    >
      <p className="text-sm text-fg-muted">
        This is the text put into WhatsApp or the mail program when you send a document. These words
        in curly brackets are filled in:{' '}
        {Object.entries(TEMPLATE_VARIABLES).map(([name, meaning], index) => (
          <span key={name}>
            {index > 0 && ', '}
            <code>{`{${name}}`}</code> ({meaning.toLowerCase()})
          </span>
        ))}
        .
      </p>
      {SHARE_TYPES.map((type) => (
        <Field key={type} label={SHARE_TYPE_LABELS[type]} error={errors[type]}>
          <TextArea
            rows={3}
            maxLength={500}
            value={values[type]}
            disabled={!canEdit}
            onChange={(event) => setValues({ ...values, [type]: event.target.value })}
          />
        </Field>
      ))}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={busy} disabled={!changed}>
            Save messages
          </Button>
          <Button onClick={() => setValues({ ...DEFAULT_TEMPLATES })} disabled={busy}>
            Use the standard messages
          </Button>
        </div>
      )}
    </form>
  )
}
