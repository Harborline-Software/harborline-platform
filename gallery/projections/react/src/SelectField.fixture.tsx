import { useState } from 'react'
import { action } from 'storybook/actions'
import { SelectField } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

export type ScenarioId =
  | 'select-field.search' | 'select-field.multiple' | 'select-field.multiple-search'
  | 'select-field.states' | 'select-field.selection' | 'select-field.keyboard-dismissal'
  | 'select-field.locale-en' | 'select-field.locale-pseudo' | 'select-field.locale-ar'
  | 'select-field.theme-light' | 'select-field.theme-dark'
  | 'select-field.content'
  | 'select-field.error-state'

export const defaultOptions = [
  { value: 'active', label: 'Active' },
  { value: 'pending', label: 'Pending review' },
  { value: 'archived', label: 'Archived' },
]

const extendedOptions = [...defaultOptions, { value: 'blocked', label: 'Blocked', disabled: true }]

export function SelectFixture({
  scenarioId, size = 'md', disabled = false, error = false, showTrailingAction = false,
}: {
  scenarioId: ScenarioId
  size?: 'sm' | 'md' | 'lg'
  disabled?: boolean
  error?: boolean
  showTrailingAction?: boolean
}) {
  const pseudo = scenarioId === 'select-field.locale-pseudo'
  const arabic = scenarioId === 'select-field.locale-ar'
  const [value, setValue] = useState(scenarioId === 'select-field.states' && !error && !disabled ? '' : 'active')
  const [values, setValues] = useState<string[]>(['active'])
  const multiple = scenarioId === 'select-field.multiple' || scenarioId === 'select-field.multiple-search'
  const searchable = scenarioId === 'select-field.search' || scenarioId === 'select-field.multiple-search'
  if (multiple) return <SelectField onOpenChange={action('SelectField.onOpenChange')} multiple searchable={searchable} name="extended-status" accessibleName="Structure status" value={values} onValueChange={withAction('SelectField.onValueChange', setValues)} options={extendedOptions} />
  if (searchable) return <SelectField
    searchable
    name="extended-status"
    accessibleName="Structure status"
    value={value}
    options={extendedOptions}
    onOpenChange={action('SelectField.onOpenChange')}
    onValueChange={withAction('SelectField.onValueChange', setValue)}
    trailingAction={showTrailingAction ? { label: query => `Request status "${query}"`, invoke: action('SelectField.trailingAction.invoke') } : undefined}
  />
  const options = arabic
    ? [{ value: 'active', label: 'نشط' }, { value: 'pending', label: 'في انتظار المراجعة' }, { value: 'archived', label: 'مؤرشف' }]
    : pseudo
      ? defaultOptions.map(option => ({ ...option, label: `⟦ ${option.label} ······ ⟧` }))
      : defaultOptions
  return <SelectField
    name={`status-${size}-${disabled ? 'disabled' : error ? 'invalid' : 'default'}`}
    value={value}
    onValueChange={withAction('SelectField.onValueChange', setValue)}
    options={options}
    placeholder={pseudo ? '⟦ Çhøøšë å šţřûçţûřë šţåţûš ······ ⟧' : arabic ? 'اختر الحالة' : undefined}
    disabled={disabled}
    error={error}
    required={error}
    size={size}
    aria-label={arabic ? 'حالة الهيكل' : 'Structure status'}
    data-case="structure-status"
  />
}
