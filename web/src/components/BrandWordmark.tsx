import { HiddenText } from 'src/components/visuallyHidden'

import { Quiet, Words } from './BrandWordmark.styles'

type Props = { name: string }

// "Book a Sport" drawn as the logo: the whole name stays the accessible name, the middle word is set small and quiet.
export const BrandWordmark = ({ name }: Props) => {
  const words = name.split(' ')
  if (words.length !== 3) return name
  const [first, middle, last] = words
  return (
    <>
      <HiddenText>{name}</HiddenText>
      <Words aria-hidden>
        {first}
        <Quiet>{middle}</Quiet>
        {last}
      </Words>
    </>
  )
}
