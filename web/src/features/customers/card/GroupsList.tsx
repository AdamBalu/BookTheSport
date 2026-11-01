import { useState } from 'react'
import { Card, Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { VerifyDocumentDialog } from 'src/components/group-membership/VerifyDocumentDialog'
import { PlusIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import { isDocumentGroup } from './customerCard.groups'
import { isReadOnlyCard } from './customerCard.readOnly'
import { Block, BlockHead } from './CustomerCardView.styles'
import { GrantDialog } from './GrantDialog'
import { GroupRow } from './GroupRow'
import { useCardCopy } from './useCardCopy'
import { useCardRefresh } from './useCardRefresh'

import type { CustomerCardDto, CustomerMembershipDto } from 'src/api/model'

// G-C6: the groups the customer is in today or later, "Přidat do skupiny" where the viewer may grant one.
export const GroupsList = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useCardCopy()
  const refresh = useCardRefresh(card.id)
  const [granting, setGranting] = useState(false)
  const [verifying, setVerifying] = useState<CustomerMembershipDto | null>(null)
  const canGrant = !isReadOnlyCard(card) && card.grantableGroups.length > 0
  return (
    <Block>
      <BlockHead bare={!canGrant}>
        <Typography variant="subtitle1" component="h2">
          {t('customerCard.groups.title')}
        </Typography>
        {canGrant && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              setGranting(true)
            }}
          >
            {t('customerCard.groups.add')}
          </Button>
        )}
      </BlockHead>
      {card.groups.length > 0 ? (
        <ListSurface>
          {card.groups.map((membership) => (
            <GroupRow
              key={membership.id}
              card={card}
              membership={membership}
              documentGroup={isDocumentGroup(card, membership.groupId)}
              onVerify={() => {
                setVerifying(membership)
              }}
            />
          ))}
        </ListSurface>
      ) : (
        <Card>
          <Typography variant="caption" component="p">
            {t(card.anonymisedAt === null ? 'customerCard.groups.none' : 'customerCard.groups.noneAnonymised')}
          </Typography>
        </Card>
      )}
      {canGrant && (
        <GrantDialog
          card={card}
          open={granting}
          onClose={() => {
            setGranting(false)
          }}
        />
      )}
      <VerifyDocumentDialog
        customer={{ id: card.id, name: `${card.firstName} ${card.lastName}` }}
        group={verifying && { groupId: verifying.groupId, validUntil: verifying.validUntil, name: verifying.groupName }}
        onSettled={refresh}
        onClose={() => {
          setVerifying(null)
        }}
      />
    </Block>
  )
}
