/**
 * Licence settings that belong to the release, not to a shop.
 *
 * LICENCE_PUBLIC_KEY is the half of the signing key that StorePro uses to check a licence. The
 * private half stays on the licence server (licence-server/README.md). Changing this key makes every
 * licence issued with the old key stop working, so it changes only if the private key is lost.
 *
 * LICENCE_SERVER_URL is where the licence server runs. Set it before building the installer, or
 * with the STOREPRO_LICENCE_URL environment variable when testing.
 */
export const LICENCE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVuhAmc3tI28p3XAdH8ecmGCsoZTF2B52bTBDMFGweuA=
-----END PUBLIC KEY-----`

export const LICENCE_SERVER_URL = 'https://licence.deepwebstudio.dev'
