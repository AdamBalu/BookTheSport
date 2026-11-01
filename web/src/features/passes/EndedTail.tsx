import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'

import { endedMembershipLine, endedPassLine, endedVoucherLine } from './passes.format'
import { EndedName, HoldingRow, RowText } from './PassesView.styles'

import type { HoldingMembershipDto, HoldingPassDto, HoldingVoucherDto, ProductKind } from 'src/api/model'

const EndedRow = ({ kind, name, line }: { kind: ProductKind; name: string; line: string }) => {
  const Icon = PRODUCT_KIND_ICON[kind]
  return (
    <HoldingRow>
      <Icon />
      <RowText>
        <EndedName variant="subtitle1" component="p">
          {name}
        </EndedName>
        <Typography variant="caption" component="p" className="tnum">
          {line}
        </Typography>
      </RowText>
    </HoldingRow>
  )
}

type EndedTailProps = {
  passes: readonly HoldingPassDto[]
  memberships: readonly HoldingMembershipDto[]
  vouchers: readonly HoldingVoucherDto[]
}

// "Skončené" (G-V5): what ended in the last 12 months, behind one button.
export const EndedTail = ({ passes, memberships, vouchers }: EndedTailProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const count = passes.length + memberships.length + vouchers.length
  return (
    <ArchivedTail count={count} label={t('passes.ended.title', { count })}>
      {passes.map((pass) => (
        <EndedRow key={pass.id} kind="pass" name={pass.name} line={endedPassLine(pass, i18n.language, t)} />
      ))}
      {memberships.map((membership) => (
        <EndedRow
          key={membership.id}
          kind="membership"
          name={membership.name}
          line={endedMembershipLine(membership, i18n.language, t)}
        />
      ))}
      {vouchers.map((voucher) => (
        <EndedRow
          key={voucher.id}
          kind="gift_voucher"
          name={voucher.name}
          line={endedVoucherLine(voucher, i18n.language, t, money)}
        />
      ))}
    </ArchivedTail>
  )
}
