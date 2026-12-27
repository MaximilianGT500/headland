import { send } from './api.ts'
import { t } from './i18n.ts'

const packed = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
const loose = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0))

export const canPasskeys = () => typeof PublicKeyCredential === 'function' && isSecureContext && !/^[\d.]+$|^\[/.test(location.hostname)

export class NoPasskey extends Error {}

const giveUp = (error: unknown): never => {
  if (error instanceof DOMException && error.name === 'InvalidStateError') throw new NoPasskey(t`Dieses Gerät hat schon einen Passkey`)
  throw new NoPasskey(t`Es wurde kein Passkey benutzt`)
}

export async function makePasskey(name: string, brand: string) {
  const asked = await send<{ challenge: string; user: { id: string; name: string }; algorithms: number[]; known: string[] }>(
    'POST',
    'account/passkeys/ask',
  )
  const made = (await navigator.credentials
    .create({
      publicKey: {
        challenge: loose(asked.challenge),
        rp: { name: brand },
        user: { id: loose(asked.user.id), name: asked.user.name, displayName: asked.user.name },
        pubKeyCredParams: asked.algorithms.map((alg) => ({ type: 'public-key', alg })),
        excludeCredentials: asked.known.map((id) => ({ type: 'public-key', id: loose(id) })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
      },
    })
    .catch(giveUp)) as PublicKeyCredential
  const answer = made.response as AuthenticatorAttestationResponse
  return send('POST', 'account/passkeys', {
    id: made.id,
    client: packed(answer.clientDataJSON),
    authenticator: packed(answer.getAuthenticatorData()),
    key: packed(answer.getPublicKey()!),
    alg: answer.getPublicKeyAlgorithm(),
    name,
  })
}

export async function enterWithPasskey() {
  const { challenge } = await send<{ challenge: string }>('POST', 'session/passkey/ask')
  const found = (await navigator.credentials
    .get({ publicKey: { challenge: loose(challenge), userVerification: 'required' } })
    .catch(giveUp)) as PublicKeyCredential
  const answer = found.response as AuthenticatorAssertionResponse
  return send('POST', 'session/passkey', {
    id: found.id,
    client: packed(answer.clientDataJSON),
    authenticator: packed(answer.authenticatorData),
    signature: packed(answer.signature),
  })
}
