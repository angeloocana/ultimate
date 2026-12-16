import type { RegistrySnapshot } from '@earendil-works/pi-durable'

export const modelRequestPolicy = (registry: RegistrySnapshot) =>
  registry.installed().find((extension) => extension.modelRequestPolicy)?.modelRequestPolicy
