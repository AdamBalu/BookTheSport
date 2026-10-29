import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { Dot, Dots, Photo, PhotoBox, PhotoStrip, StepButton } from './HeroPhotos.styles'

import type { ImageDto } from 'src/api/model'

// The centre's photos in the hero's photo box: swipe or scroll, the arrows, or the keyboard on the focused strip.
export const HeroPhotos = ({ photos }: { photos: ImageDto[] }) => {
  const { t } = useTranslation()
  const strip = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(0)
  const several = photos.length > 1
  const show = (index: number) => {
    const element = strip.current
    if (element) element.scrollTo({ left: index * element.clientWidth })
  }
  return (
    <PhotoBox>
      <PhotoStrip
        ref={strip}
        role="region"
        aria-label={t('publicHome.photos')}
        tabIndex={several ? 0 : undefined}
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget
          setCurrent(Math.round(scrollLeft / clientWidth))
        }}
      >
        {photos.map((photo, index) => (
          <Photo
            key={photo.url}
            src={photo.url}
            width={photo.width}
            height={photo.height}
            loading={index === 0 ? 'eager' : 'lazy'}
            alt={t('publicHome.photo', { index: index + 1, count: photos.length })}
          />
        ))}
      </PhotoStrip>
      {several && (
        <>
          <StepButton
            side="start"
            aria-label={t('publicHome.previousPhoto')}
            disabled={current === 0}
            onClick={() => {
              show(current - 1)
            }}
          >
            <ChevronLeftIcon />
          </StepButton>
          <StepButton
            side="end"
            aria-label={t('publicHome.nextPhoto')}
            disabled={current === photos.length - 1}
            onClick={() => {
              show(current + 1)
            }}
          >
            <ChevronRightIcon />
          </StepButton>
          <Dots aria-hidden>
            {photos.map((photo, index) => (
              <Dot key={photo.url} current={index === current} />
            ))}
          </Dots>
        </>
      )}
    </PhotoBox>
  )
}
