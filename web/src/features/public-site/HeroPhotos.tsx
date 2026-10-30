import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { Counter, Photo, PhotoBox, PhotoStrip, StepButton, Steps } from './HeroPhotos.styles'

import type { ImageDto } from 'src/api/model'

// The centre's photos (mockup .ph-photo): swipe or scroll, the arrows, or the keyboard on the focused strip.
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
          <Counter aria-hidden>{t('publicHome.photoCounter', { index: current + 1, count: photos.length })}</Counter>
          <Steps>
            <StepButton
              aria-label={t('publicHome.previousPhoto')}
              disabled={current === 0}
              onClick={() => {
                show(current - 1)
              }}
            >
              <ChevronLeftIcon />
            </StepButton>
            <StepButton
              aria-label={t('publicHome.nextPhoto')}
              disabled={current === photos.length - 1}
              onClick={() => {
                show(current + 1)
              }}
            >
              <ChevronRightIcon />
            </StepButton>
          </Steps>
        </>
      )}
    </PhotoBox>
  )
}
