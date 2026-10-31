import { BlockList, isIP } from 'node:net'

interface CidrEntry {
  address: string
  prefix: number
  family: 'ipv4' | 'ipv6'
}

const parseEntry = (entry: string): CidrEntry | null => {
  const [address = '', prefixText = '', ...rest] = entry.trim().split('/')
  const version = isIP(address)
  if (version === 0 || rest.length > 0 || !/^\d{1,3}$/.test(prefixText)) return null
  const prefix = Number(prefixText)
  if (prefix > (version === 4 ? 32 : 128)) return null
  return { address, prefix, family: version === 4 ? 'ipv4' : 'ipv6' }
}

/** `a.b.c.d/n` and `x::y/n`, comma separated. Null when any entry isn't one. */
const parseCidrList = (list: string): CidrEntry[] | null => {
  const entries = list.split(',').map(parseEntry)
  return entries.every((entry) => entry !== null) ? entries : null
}

export const isCidrList = (list: string): boolean => parseCidrList(list) !== null

export const cidrBlockList = (list: string): BlockList => {
  const blockList = new BlockList()
  for (const { address, prefix, family } of parseCidrList(list) ?? []) blockList.addSubnet(address, prefix, family)
  return blockList
}

/** In either IPv6 form too: node matches `::ffff:a.b.c.d` against the IPv4 rules. An invalid address is never in. */
export const cidrListHas = (blockList: BlockList, ip: string): boolean => {
  const version = isIP(ip)
  return version !== 0 && blockList.check(ip, version === 4 ? 'ipv4' : 'ipv6')
}

/** Any loopback address in any form, a wide range like `0.0.0.0/0` included. */
export const cidrListHasLoopback = (list: string): boolean => {
  const blockList = cidrBlockList(list)
  const entries = parseCidrList(list) ?? []
  return (
    entries.some(({ address }) => /^(::ffff:)?127\./i.test(address)) ||
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].some((ip) => cidrListHas(blockList, ip))
  )
}
