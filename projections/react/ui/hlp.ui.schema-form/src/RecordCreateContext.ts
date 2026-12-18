import * as React from 'react'
import type { RecordCreateCapability, RecordCreateRequest } from './SchemaForm.types'

/** A target the host created from a field, kept so the field can show it before the host lists it. */
export interface CreatedTarget { id: string; displayText: string; kindName: string; saveStatus: 'unsubmitted' | 'failed' | 'saved' }

export interface RecordCreateState {
  recordCreateCapabilities?: Readonly<Record<string, RecordCreateCapability>>
  /** Registers the live picker for this field instance and returns its cleanup. */
  registerPicker?: (fieldId: string, select: (id: string) => void) => () => void
  /** Resolves the originating picker's current change callback when the host reports a created target. */
  requestRecordCreate?: (request: RecordCreateRequest, kindName: string, fieldId: string) => void
  pending?: { fieldId: string; text: string } | null
  created?: Readonly<Record<string, CreatedTarget>>
}

export const RecordCreateContext = React.createContext<RecordCreateState>({})
export const RecordCreateFieldIdContext = React.createContext<string | undefined>(undefined)
