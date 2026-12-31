import { describe, it, expect } from 'vitest'
import { hashSync } from 'bcryptjs'
import { createAuthCallback, createNoAuthCallback } from '../auth.js'

function authenticate(stored: string, password: string, username = 'testuser') {
  const onAuth = createAuthCallback({ user: 'testuser', pass: stored })

  return new Promise<boolean>((resolve) => {
    onAuth(
      { method: 'PLAIN', username, password },
      { id: '1', remoteAddress: '127.0.0.1' },
      (error) => resolve(error === null)
    )
  })
}

describe('createAuthCallback with a bcrypt hash', () => {
  const hash = hashSync('testpass', 4)

  it('should accept the password behind the hash', async () => {
    expect(await authenticate(hash, 'testpass')).toBe(true)
  })

  it('should accept a $2y$ hash, as created by htpasswd', async () => {
    const htpasswdHash = '$2y$04$uYbu7QTnmsbthuXbIRBmbOX.PTnHwR7CoylKOrdq31CvxmQzI0vNS'

    expect(await authenticate(htpasswdHash, 'testpass')).toBe(true)
  })

  it('should reject a wrong password, a wrong username and the hash itself', async () => {
    expect(await authenticate(hash, 'wrongpass')).toBe(false)
    expect(await authenticate(hash, 'testpass', 'wronguser')).toBe(false)
    expect(await authenticate(hash, hash)).toBe(false)
  })

  it('should keep treating an incomplete hash as plain text', async () => {
    expect(await authenticate('$2b$10$secret', '$2b$10$secret')).toBe(true)
  })
})

describe('createAuthCallback', () => {
  const credentials = { user: 'testuser', pass: 'testpass' }

  it('should authenticate valid credentials', () => {
    const onAuth = createAuthCallback(credentials)
    const callback = (error: Error | null, result?: { user: string }) => {
      expect(error).toBeNull()
      expect(result?.user).toBe('testuser')
    }

    onAuth(
      { method: 'PLAIN', username: 'testuser', password: 'testpass' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })

  it('should reject invalid username', () => {
    const onAuth = createAuthCallback(credentials)
    const callback = (error: Error | null) => {
      expect(error).toBeInstanceOf(Error)
      expect(error?.message).toBe('Invalid username or password')
    }

    onAuth(
      { method: 'PLAIN', username: 'wronguser', password: 'testpass' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })

  it('should reject invalid password', () => {
    const onAuth = createAuthCallback(credentials)
    const callback = (error: Error | null) => {
      expect(error).toBeInstanceOf(Error)
      expect(error?.message).toBe('Invalid username or password')
    }

    onAuth(
      { method: 'PLAIN', username: 'testuser', password: 'wrongpass' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })

  it('should reject missing username', () => {
    const onAuth = createAuthCallback(credentials)
    const callback = (error: Error | null) => {
      expect(error).toBeInstanceOf(Error)
      expect(error?.message).toBe('Username and password must be provided')
    }

    onAuth(
      { method: 'PLAIN', password: 'testpass' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })

  it('should reject missing password', () => {
    const onAuth = createAuthCallback(credentials)
    const callback = (error: Error | null) => {
      expect(error).toBeInstanceOf(Error)
      expect(error?.message).toBe('Username and password must be provided')
    }

    onAuth(
      { method: 'PLAIN', username: 'testuser' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })
})

describe('createNoAuthCallback', () => {
  it('should reject all authentication attempts', () => {
    const onAuth = createNoAuthCallback()
    const callback = (error: Error | null) => {
      expect(error).toBeInstanceOf(Error)
      expect(error?.message).toBe('Authentication not enabled')
    }

    onAuth(
      { method: 'PLAIN', username: 'any', password: 'any' },
      { id: '1', remoteAddress: '127.0.0.1' },
      callback
    )
  })
})
