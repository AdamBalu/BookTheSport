import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import {
  getCompanyGetNumberSeriesQueryKey,
  getCompanyGetQueryKey,
  useCompanyPatch,
  useCompanyPatchNumberSeries,
} from 'src/api/endpoints/centre-company/centre-company'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'

import type {
  BillingDocumentKind,
  CompanyDto,
  NumberSeriesDto,
  PatchCompanyDto,
  PatchNumberSeriesDto,
} from 'src/api/model'
import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'

// One field's write at a time. The address's two fields send one list between them, so their writes must arrive in order
// (the mutation scope); the answer becomes the cached read, which the banner and the "Další:" captions follow.
export const useCompanyWrites = () => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const company = useCompanyPatch({
    mutation: {
      scope: { id: 'company' },
      onSuccess: (answer) => {
        queryClient.setQueryData<CompanyDto>(getCompanyGetQueryKey(), answer)
      },
    },
  })
  const series = useCompanyPatchNumberSeries({
    mutation: {
      onSuccess: (answer) => {
        queryClient.setQueryData<NumberSeriesDto[]>(getCompanyGetNumberSeriesQueryKey(), (rows) =>
          rows?.map((row) => (row.kind === answer.kind ? answer : row)),
        )
      },
    },
  })
  return {
    patchCompany: (data: PatchCompanyDto) => company.mutateAsync({ data }),
    patchSeries: (kind: BillingDocumentKind, data: PatchNumberSeriesDto) => series.mutateAsync({ kind, data }),
    describe: (error: unknown): FieldSaveError => describeSaveError(t, error),
  }
}
export type CompanyWrites = ReturnType<typeof useCompanyWrites>
