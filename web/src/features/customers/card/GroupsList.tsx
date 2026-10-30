import { useState } from 'react'
import { Button, Card, Typography } from '@mui/material'

import { PlusIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import { isDocumentGroup } from './customerCard.groups'
import { Block, BlockHead } from './CustomerCardView.styles'
import { GrantDialog } from './GrantDialog'
import { GroupRow } from './GroupRow'
import { useCardCopy } from './useCardCopy'
import { VerifyDialog } from './VerifyDialog'

import type { CustomerCardDto, CustomerMembershipDto } from 'src/api/model'

// G-C6: the groups the customer is in today or later, "Přidat do skupiny" where the viewer may grant one.
export const GroupsList = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useCardCopy()
  const [granting, setGranting] = useState(false)
  const [verifying, setVerifying] = useState<CustomerMembershipDto | null>(null)
  const canGrant = !card.viewer.support && card.grantableGroups.length > 0
  return (
    <Block>
      <BlockHead>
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
              student={isDocumentGroup(card, membership.groupId)}
              onVerify={() => {
                setVerifying(membership)
              }}
            />
          ))}
        </ListSurface>
      ) : (
        <Card>
          <Typography variant="caption" component="p">
            {t('customerCard.groups.none')}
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
      <VerifyDialog
        card={card}
        membership={verifying}
        onClose={() => {
          setVerifying(null)
        }}
      />
    </Block>
  )
}
