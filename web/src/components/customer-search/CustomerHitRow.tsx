import { useTranslation } from 'react-i18next'

import { Avatar } from 'src/components/Avatar'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCustomerNumber } from 'src/utils/customerNumber'
import { initials } from 'src/utils/initials'
import { formatPhone } from 'src/utils/phone'
import { searchHighlight } from 'src/utils/searchHighlight'

import { Badges, Hit, OutlinedBadge, Row, RowLine, RowName, RowText } from './CustomerSearchField.styles'
import { MAX_HIT_BADGES, useHitBadges } from './useHitBadges'

import type { CustomerHitDto } from 'src/api/model'

type CustomerHitRowProps = {
  id: string
  hit: CustomerHitDto
  query: string
  active: boolean
  onChoose: () => void
  onHover: () => void
}

// One result (mockup .search-pop .item): initials, the name with the matched part marked, the contact line and at
// most three badges, the rest collapsed into "+N".
export const CustomerHitRow = ({ id, hit, query, active, onChoose, onHover }: CustomerHitRowProps) => {
  const { t } = useTranslation()
  const badges = useHitBadges()(hit)
  const shown = badges.slice(0, MAX_HIT_BADGES)
  const hidden = badges.length - shown.length
  const name = `${hit.firstName} ${hit.lastName}`
  const line = [
    hit.phoneE164 && formatPhone(hit.phoneE164),
    hit.email ?? t('customers.hit.number', { number: formatCustomerNumber(hit.customerNumber) }),
    !hit.hasAccount && t('customers.hit.noAccount'),
  ].filter(Boolean)
  return (
    <Row
      id={id}
      role="option"
      aria-selected={active}
      data-active={active}
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={onChoose}
      onMouseMove={onHover}
    >
      <Avatar aria-hidden>{initials(hit.firstName, hit.lastName)}</Avatar>
      <RowText>
        <RowName>
          {hit.matchedBy === 'name'
            ? searchHighlight(name, query).map((segment, index) =>
                segment.hit ? <Hit key={index}>{segment.text}</Hit> : segment.text,
              )
            : name}
        </RowName>
        <RowLine>{line.join(' · ')}</RowLine>
        {shown.length > 0 && (
          <Badges>
            {shown.map((badge) =>
              badge.tone === 'neutral' ? (
                <OutlinedBadge key={badge.key} tone="neutral">
                  {badge.label}
                </OutlinedBadge>
              ) : (
                <StatusBadge key={badge.key} tone={badge.tone}>
                  {badge.label}
                </StatusBadge>
              ),
            )}
            {hidden > 0 && (
              <OutlinedBadge tone="neutral" aria-label={t('customers.badge.more', { count: hidden })}>
                {t('customers.badge.moreShort', { count: hidden })}
              </OutlinedBadge>
            )}
          </Badges>
        )}
      </RowText>
      <ChevronRightIcon className="chevron" />
    </Row>
  )
}
