import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { CheckIcon, IndoorIcon, SunIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { courtSurfaceLabel } from 'src/utils/surfaceLabel'

import { CourtDrawing } from './CourtDrawing'
import { COURT_TILE_ATTRIBUTE, courtGroups } from './courtHighlight'
import { Group, GroupHead, Plan, Tile, TileCheck, TileName, Tiles, TileSkeleton, TileSurface } from './CourtMap.styles'
import { DayRetry } from './DayColumn.styles'

import type { BookingResourceRefDto } from 'src/api/model'

type CourtTilesProps = {
  courts: readonly BookingResourceRefDto[] | undefined
  count: number
  failed: boolean
  retrying: boolean
  onRetry: () => void
  picked: readonly string[]
  onToggle: (id: string) => void
}

// The map's courts under Uvnitř and Venku (no heading when there is one group), each a toggle with its surface in words.
export const CourtTiles = ({ courts, count, failed, retrying, onRetry, picked, onToggle }: CourtTilesProps) => {
  const { t, i18n } = useTranslation()
  const holding = useSkeletonHold(!courts && !failed)
  if (failed)
    return (
      <DayRetry>
        <Typography variant="caption" component="p">
          {t('booking.map.error')}
        </Typography>
        <Button loading={retrying} onClick={onRetry}>
          {t('common.action.reload')}
        </Button>
      </DayRetry>
    )
  if (holding || !courts)
    return (
      <LateSkeleton>
        <Tiles>
          {Array.from({ length: count }, (_, index) => (
            <TileSkeleton key={index} variant="rounded" />
          ))}
        </Tiles>
      </LateSkeleton>
    )
  const groups = courtGroups(courts)
  // Courts that state no surface are just names; "Neuvedeno" only tells one apart from the others.
  const anySurface = courts.some(({ surface }) => surface !== null)
  return groups.map(({ key, courts: inGroup }) => (
    <Group key={key} aria-label={t(`booking.map.${key}`)}>
      {groups.length > 1 && (
        <GroupHead>
          {key === 'indoor' ? <IndoorIcon /> : <SunIcon />}
          {t(`booking.map.${key}`)}
        </GroupHead>
      )}
      <Tiles>
        {inGroup.map(({ id, name, surface, surfaceName }) => {
          const on = picked.includes(id)
          return (
            <Tile
              key={id}
              type="button"
              {...{ [COURT_TILE_ATTRIBUTE]: id }}
              aria-pressed={on}
              onClick={() => {
                onToggle(id)
              }}
            >
              <Plan surface={surface} aria-hidden>
                <CourtDrawing />
              </Plan>
              {on && (
                <TileCheck aria-hidden>
                  <CheckIcon />
                </TileCheck>
              )}
              <TileName>{name}</TileName>
              {anySurface && (
                <TileSurface>
                  {surface
                    ? courtSurfaceLabel({ surface, surfaceName }, t, i18n.language)
                    : t('catalogue.resource.surfaceNone')}
                </TileSurface>
              )}
            </Tile>
          )
        })}
      </Tiles>
    </Group>
  ))
}
