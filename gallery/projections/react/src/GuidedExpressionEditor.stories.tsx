import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { GuidedExpressionEditor, type RulesExpression } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function DefaultExpression() {
  const [expression, setExpression] = useState<RulesExpression>({ kind: 'Literal', valueType: 'Text', value: 'Draft' })
  return <GuidedExpressionEditor
    site="default"
    value={expression}
    onChange={withAction('GuidedExpressionEditor.onChange', setExpression)}
  />
}

const meta = { title: 'Platform/Guided Expression Editor', component: DefaultExpression } satisfies Meta<typeof DefaultExpression>
export default meta
type Story = StoryObj<typeof meta>
export const DefaultValue: Story = {}
