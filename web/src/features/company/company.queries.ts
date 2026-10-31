import { useQuery } from '@tanstack/react-query'

import { paymentGatewayTest } from 'src/api/endpoints/payment-gateway/payment-gateway'

export const GATEWAY_TEST_KEY = ['payment-gateway', 'test'] as const

// "Nabízené platební metody" reads the gateway's answer (D4). The route is a POST that changes nothing, so it is read as
// a query: once per connected page, and again on "Ověřit znovu".
export const useGatewayMethods = (connected: boolean) =>
  useQuery({
    queryKey: GATEWAY_TEST_KEY,
    queryFn: () => paymentGatewayTest(),
    enabled: connected,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })
