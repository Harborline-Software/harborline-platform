import * as React from 'react'
import type { RecordCreateCapability, RecordCreateRequest } from './SchemaForm.types'

/** A target the host created from a field, kept so the field can show it before the host lists it. */
export interface CreatedTarget { id: string; displayText: string; kindName: string; awaitingSave: boolean }

export interface RecordCreateState {
  recordCreateCapabilities?: Readonly<Record<string, RecordCreateCapability>>
  /** Raises the request unless one is outstanding; `select` sets the field when the host reports a created target. */
  requestRecordCreate?: (request: RecordCreateRequest, kindName: string, select: (id: string) => void) => void
  pending?: RecordCreateRequest | null
  created?: Readonly<Record<string, CreatedTarget>>
  /** The last submit failed; a created target still awaiting the referencing record's save says so. */
  submitFailed?: boolean
}

export const RecordCreateContext = React.createContext<RecordCreateState>({})
