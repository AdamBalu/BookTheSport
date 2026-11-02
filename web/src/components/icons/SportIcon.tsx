import {
  BadmintonIcon,
  BasketballIcon,
  BeachVolleyballIcon,
  BilliardsIcon,
  BowlingIcon,
  ClimbingIcon,
  FitnessIcon,
  FloorballIcon,
  FootballIcon,
  GenericSportIcon,
  GroupClassIcon,
  HandballIcon,
  IceSkatingIcon,
  KidsClubIcon,
  MassageIcon,
  NohejbalIcon,
  PadelIcon,
  PickleballIcon,
  SaunaIcon,
  SquashIcon,
  SwimmingIcon,
  TableTennisIcon,
  TennisIcon,
  VolleyballIcon,
  WellnessIcon,
} from './sportIcons'

import type { SvgIconProps } from '@mui/material'
import type { SportPreset } from 'src/api/model'

const SPORT_ICON: Record<SportPreset, typeof GenericSportIcon> = {
  squash: SquashIcon,
  badminton: BadmintonIcon,
  tennis: TennisIcon,
  padel: PadelIcon,
  table_tennis: TableTennisIcon,
  pickleball: PickleballIcon,
  volleyball: VolleyballIcon,
  beach_volleyball: BeachVolleyballIcon,
  nohejbal: NohejbalIcon,
  basketball: BasketballIcon,
  football: FootballIcon,
  floorball: FloorballIcon,
  handball: HandballIcon,
  bowling: BowlingIcon,
  billiards: BilliardsIcon,
  climbing: ClimbingIcon,
  fitness: FitnessIcon,
  group_class: GroupClassIcon,
  swimming: SwimmingIcon,
  ice_skating: IceSkatingIcon,
  sauna: SaunaIcon,
  wellness: WellnessIcon,
  massage: MassageIcon,
  kids_club: KidsClubIcon,
}

export const SportIcon = ({ preset, ...svgProps }: SvgIconProps & { preset: SportPreset | null }) => {
  const Icon = preset ? SPORT_ICON[preset] : GenericSportIcon
  return <Icon {...svgProps} />
}
