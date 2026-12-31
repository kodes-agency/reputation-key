import { useState, type ComponentProps, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { IconButton } from '#/components/ui/icon-button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Input } from '#/components/ui/input'
import { describedByOf, FormFieldFrame } from './form-field-frame'

export type BaseFieldApi = {
  name: string
  state: {
    value: string
    meta: {
      isTouched: boolean
      isValid: boolean
      errors: Array<{ message?: string } | undefined>
    }
  }
  handleBlur: () => void
  handleChange: (value: string) => void
}

type Props = Readonly<{
  field: BaseFieldApi
  label: string
  id: string
  type?: string
  /** Name after Show / Hide. Only password fields can opt in. */
  revealPassword?: string
  leadingIcon?: ReactNode
  placeholder?: string
  autoComplete?: string
  disabled?: boolean
  /** Shown and submitted, never edited (a value the page already decided). */
  readOnly?: boolean
  maxLength?: number
  className?: string
  /** The person may leave it empty: the label says "Optional". */
  optional?: boolean
  /** A line under the field on what it is for; the input names it as its description. */
  description?: ReactNode
}>

function usePasswordVisibility({
  id,
  type,
  revealPassword,
  disabled,
}: Pick<Props, 'id' | 'type' | 'revealPassword' | 'disabled'>) {
  const canReveal = type === 'password' && Boolean(revealPassword)
  const [visible, setVisible] = useState(false)
  const toggle = canReveal ? (
    <InputGroupAddon align="inline-end">
      <IconButton
        label={`${visible ? 'Hide' : 'Show'} ${revealPassword}`}
        aria-controls={id}
        disabled={disabled}
        tooltip={false}
        onClick={() => setVisible((previous) => !previous)}
      >
        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </IconButton>
    </InputGroupAddon>
  ) : null

  return { type: canReveal && visible ? 'text' : type, toggle }
}

export function FormTextField({
  field,
  label,
  id,
  type = 'text',
  revealPassword,
  leadingIcon,
  placeholder,
  autoComplete,
  disabled,
  readOnly,
  maxLength,
  className,
  optional,
  description,
}: Props) {
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
  const password = usePasswordVisibility({ id, type, revealPassword, disabled })
  const control: ComponentProps<typeof Input> = {
    id,
    name: field.name,
    type: password.type,
    value: field.state.value,
    onBlur: field.handleBlur,
    onChange: (event) => field.handleChange(event.target.value),
    'aria-invalid': isInvalid,
    'aria-describedby': describedByOf(id, description, isInvalid),
    placeholder,
    autoComplete,
    disabled,
    readOnly,
    maxLength,
    className,
  }

  return (
    <FormFieldFrame
      id={id}
      label={label}
      optional={optional}
      description={description}
      invalid={isInvalid}
      errors={isInvalid ? field.state.meta.errors : undefined}
    >
      {password.toggle || leadingIcon ? (
        <InputGroup>
          {leadingIcon ? (
            <InputGroupAddon aria-hidden>{leadingIcon}</InputGroupAddon>
          ) : null}
          <InputGroupInput {...control} />
          {password.toggle}
        </InputGroup>
      ) : (
        <Input {...control} />
      )}
    </FormFieldFrame>
  )
}
