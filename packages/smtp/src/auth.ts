/**
 * @maildev/smtp - Authentication handlers
 *
 * SMTP authentication callback handlers.
 */

import { compare } from 'bcryptjs'

import type { SMTPAuth } from './types.js'

// Only a complete bcrypt hash is treated as one, so other passwords stay plain text
const BCRYPT_HASH = /^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/

/**
 * Authentication callback info from smtp-server
 */
interface AuthInfo {
  method: string
  username?: string
  password?: string
}

/**
 * Authentication session from smtp-server
 */
interface AuthSession {
  id: string
  remoteAddress: string
}

/**
 * Authentication callback function
 */
type AuthCallback = (error: Error | null, result?: { user: string }) => void

/**
 * Create an authentication callback for smtp-server
 *
 * @param credentials - Username and password credentials. The password may be
 * plain text or a bcrypt hash of the password that clients send.
 * @returns Authentication callback function
 */
export function createAuthCallback(
  credentials: SMTPAuth
): (auth: AuthInfo, session: AuthSession, callback: AuthCallback) => void {
  const isHashed = BCRYPT_HASH.test(credentials.pass)

  return function onAuth(
    auth: AuthInfo,
    _session: AuthSession,
    callback: AuthCallback
  ): void {
    if (!auth.username || !auth.password) {
      return callback(new Error('Username and password must be provided'))
    }

    const finish = (passwordMatches: boolean) => {
      if (auth.username !== credentials.user || !passwordMatches) {
        return callback(new Error('Invalid username or password'))
      }

      callback(null, { user: credentials.user })
    }

    if (!isHashed) {
      return finish(auth.password === credentials.pass)
    }

    compare(auth.password, credentials.pass).then(finish, callback)
  }
}

/**
 * Create a no-op authentication callback that rejects all auth attempts
 * Used when auth is disabled
 */
export function createNoAuthCallback(): (
  auth: AuthInfo,
  session: AuthSession,
  callback: AuthCallback
) => void {
  return function onAuth(
    _auth: AuthInfo,
    _session: AuthSession,
    callback: AuthCallback
  ): void {
    callback(new Error('Authentication not enabled'))
  }
}
