import { HiddenText } from 'src/components/visuallyHidden'

import { Quiet, Words } from './BrandWordmark.styles'

type Props = { name: string }

const PRODUCT_NAME = /^(Book)(The)(Sport)$/

// "BookTheSport" drawn as the logo: the whole name stays the accessible name, "the" is set small and quiet.
export const BrandWordmark = ({ name }: Props) => {
  const parts = PRODUCT_NAME.exec(name)
  if (!parts) return name
  const [, first, , last] = parts
  return (
    <>
      <HiddenText>{name}</HiddenText>
      <Words aria-hidden>
        {first}
        <Quiet>the</Quiet>
        {last}
      </Words>
    </>
  )
}
