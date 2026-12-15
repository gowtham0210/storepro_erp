import { LICENCE_SERVER_URL } from '../licence/licenceConfig'

/**
 * Update settings that belong to the release, not to a shop.
 *
 * UPDATE_PUBLIC_KEY is the half of the update signing key that StorePro uses to check the update list
 * (latest.yml). The private half stays with the developers who release (`npm run update-keys`, then
 * docs/releasing.md). While this is empty StorePro does not update itself, so a release can never
 * be trusted by mistake. If the private key is lost, shops need a new installer by hand.
 *
 * UPDATE_FEED_URL is where the server keeps the update list. Keep it the same as `publish.url` in
 * electron-builder.yml. STOREPRO_UPDATE_URL and STOREPRO_UPDATE_PUBLIC_KEY replace them when testing.
 */
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAnpCpDIVhIxKHnWxrW1UzqcM+qvd68CoGh8fLSlDIpXk=
-----END PUBLIC KEY-----
`

export const UPDATE_FEED_URL = `${LICENCE_SERVER_URL}/updates/stable`
