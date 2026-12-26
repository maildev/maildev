import { describe, it, expect } from 'vitest'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DEFAULT_CONFIG, defaultMailDir, getDefaultConfig } from '../../config/defaults.js'

describe('DEFAULT_CONFIG', () => {
  it('should have correct SMTP defaults', () => {
    expect(DEFAULT_CONFIG.smtp).toBe(1025)
    expect(DEFAULT_CONFIG.ip).toBe('::')
  })

  it('should have correct web server defaults', () => {
    expect(DEFAULT_CONFIG.web).toBe(1080)
    expect(DEFAULT_CONFIG.webIp).toBe('0.0.0.0')
    expect(DEFAULT_CONFIG.basePathname).toBe('/')
  })

  it('should have logging disabled by default', () => {
    expect(DEFAULT_CONFIG.verbose).toBe(false)
    expect(DEFAULT_CONFIG.silent).toBe(false)
    expect(DEFAULT_CONFIG.logMailContents).toBe(false)
    expect(DEFAULT_CONFIG.logFormat).toBe('text')
  })

  it('should have MCP disabled by default', () => {
    expect(DEFAULT_CONFIG.mcp).toBe(false)
  })

  it('should not have optional properties set', () => {
    expect(DEFAULT_CONFIG.incomingUser).toBeUndefined()
    expect(DEFAULT_CONFIG.incomingPass).toBeUndefined()
    expect(DEFAULT_CONFIG.webUser).toBeUndefined()
    expect(DEFAULT_CONFIG.webPass).toBeUndefined()
    expect(DEFAULT_CONFIG.mailDirectory).toBeUndefined()
    expect(DEFAULT_CONFIG.outgoingHost).toBeUndefined()
  })
})

describe('defaultMailDir', () => {
  it('should namespace the default spool with the process uid', () => {
    const uid = process.getuid?.() ?? 'shared'
    expect(defaultMailDir()).toBe(join(tmpdir(), `maildev-${uid}`))
  })

  it('should not use a shared maildev directory under tmpdir', () => {
    expect(defaultMailDir()).not.toBe(join(tmpdir(), 'maildev'))
    expect(basename(defaultMailDir())).not.toBe('maildev')
  })
})

describe('getDefaultConfig', () => {
  it('should return a copy of default config', () => {
    const config = getDefaultConfig()
    expect(config).toEqual(DEFAULT_CONFIG)
    expect(config).not.toBe(DEFAULT_CONFIG)
  })

  it('should return independent copies', () => {
    const config1 = getDefaultConfig()
    const config2 = getDefaultConfig()

    config1.smtp = 9999
    expect(config2.smtp).toBe(1025)
    expect(DEFAULT_CONFIG.smtp).toBe(1025)
  })
})
