import type { DocumentDraft } from '@harborline-software/ui-react'

export const draft: DocumentDraft = {"identity":"","revision":null,"name":"template.invoice","documentType":"invoice","locale":{"kind":"fixed","tag":"fr-FR"},"style":{"brandName":"Harborline","logoAssetRef":"sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"},"blocks":[{"id":"block-1","collapseBelow":"md","breakBefore":true,"breakAfter":true,"breakInside":"avoid_page","lines":[{"runs":[{"text":"Total: "},{"fieldPath":"record.total","fallback":"Not supplied"}]}]}],"masters":{"first":{"centerRegion":"masthead"},"left":{"leftRegion":"folio"},"right":{"rightRegion":"folio"}}}
export const catalogue = { fields: ['record.total'], regions: [{ id: 'masthead', label: 'Masthead' }, 'folio'], samples: [{ id: 'example', label: 'Example invoice (sample)' }], records: ['record.1'] }
export const pageFlow = { blocks: [{ id: 'block-1', pageVariant: 'first' as const, content: 'Host contract fixture' }] }
export const previewInvoice = async () => ({ minted: false as const, localeTag: 'fr-FR', blocks: [{ id: 'block-1', content: 'Total: Not supplied' }] })
