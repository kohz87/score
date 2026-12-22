export { credentialIds, providerLabel } from './settings-catalog.ts'
export { messagingRows, readProfilePlatforms } from './settings-gateway.ts'
import { LiveSettingsConnections } from './settings-connections.ts'

/** Provider and connection settings of the live Hermes adapter. */
export class LiveSettings extends LiveSettingsConnections {}
