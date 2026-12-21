import { getBridge } from '@/store'

export function inferenceGateway() {
  return getBridge()?.gateway
}
