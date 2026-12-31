import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Logger, createLogger } from '../../utils/logger.js'

describe('Logger', () => {
  let consoleSpy: {
    log: ReturnType<typeof vi.spyOn>
    warn: ReturnType<typeof vi.spyOn>
    error: ReturnType<typeof vi.spyOn>
  }

  beforeEach(() => {
    consoleSpy = {
      log: vi.spyOn(console, 'log').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('constructor', () => {
    it('should create logger with default options', () => {
      const logger = new Logger()
      logger.info('test')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should respect verbose option', () => {
      const logger = new Logger({ verbose: true })
      logger.debug('test debug')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should respect silent option', () => {
      const logger = new Logger({ silent: true })
      logger.info('test')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('configure', () => {
    it('should update verbose setting', () => {
      const logger = new Logger({ verbose: false })
      logger.debug('before')
      expect(consoleSpy.log).not.toHaveBeenCalled()

      logger.configure({ verbose: true })
      logger.debug('after')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should update silent setting', () => {
      const logger = new Logger({ silent: false })
      logger.info('before')
      expect(consoleSpy.log).toHaveBeenCalledTimes(1)

      logger.configure({ silent: true })
      logger.info('after')
      expect(consoleSpy.log).toHaveBeenCalledTimes(1) // Still 1, not called again
    })
  })

  describe('debug', () => {
    it('should not log when not verbose', () => {
      const logger = new Logger({ verbose: false })
      logger.debug('test')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })

    it('should log when verbose', () => {
      const logger = new Logger({ verbose: true })
      logger.debug('test message')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should not log when silent (even if verbose)', () => {
      const logger = new Logger({ verbose: true, silent: true })
      logger.debug('test')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('info', () => {
    it('should log message', () => {
      const logger = new Logger()
      logger.info('test info')
      expect(consoleSpy.log).toHaveBeenCalledWith('test info')
    })

    it('should log with additional arguments', () => {
      const logger = new Logger()
      logger.info('test', { foo: 'bar' })
      expect(consoleSpy.log).toHaveBeenCalledWith('test', { foo: 'bar' })
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.info('test')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('success', () => {
    it('should log message', () => {
      const logger = new Logger()
      logger.success('operation completed')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.success('test')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('warn', () => {
    it('should log warning', () => {
      const logger = new Logger()
      logger.warn('test warning')
      expect(consoleSpy.warn).toHaveBeenCalled()
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.warn('test')
      expect(consoleSpy.warn).not.toHaveBeenCalled()
    })
  })

  describe('error', () => {
    it('should log error', () => {
      const logger = new Logger()
      logger.error('test error')
      expect(consoleSpy.error).toHaveBeenCalled()
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.error('test')
      expect(consoleSpy.error).not.toHaveBeenCalled()
    })
  })

  describe('banner', () => {
    it('should log multiple lines', () => {
      const logger = new Logger()
      logger.banner(['Line 1', 'Line 2', 'Line 3'])
      // 2 empty lines + 3 content lines = 5 calls
      expect(consoleSpy.log).toHaveBeenCalledTimes(5)
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.banner(['Line 1', 'Line 2'])
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('keyValue', () => {
    it('should log key-value pair', () => {
      const logger = new Logger()
      logger.keyValue('Port', '1025')
      expect(consoleSpy.log).toHaveBeenCalled()
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.keyValue('Port', '1025')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('email', () => {
    it('should log email information', () => {
      const logger = new Logger()
      logger.email('sender@test.com', 'recipient@test.com', 'Test Subject')
      expect(consoleSpy.log).toHaveBeenCalledTimes(2) // One for main line, one for subject
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.email('sender@test.com', 'recipient@test.com', 'Test Subject')
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })

  describe('emailContents', () => {
    it('should log JSON email contents', () => {
      const logger = new Logger()
      const email = { subject: 'Test', from: 'test@test.com' }
      logger.emailContents(email)
      expect(consoleSpy.log).toHaveBeenCalledTimes(2) // Label + JSON
    })

    it('should not log when silent', () => {
      const logger = new Logger({ silent: true })
      logger.emailContents({ subject: 'Test' })
      expect(consoleSpy.log).not.toHaveBeenCalled()
    })
  })
})

describe('Logger json format', () => {
  let consoleSpy: {
    log: ReturnType<typeof vi.spyOn>
    warn: ReturnType<typeof vi.spyOn>
    error: ReturnType<typeof vi.spyOn>
  }

  beforeEach(() => {
    consoleSpy = {
      log: vi.spyOn(console, 'log').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  /**
   * Every call must be exactly one string argument holding one line of JSON
   */
  const records = (spy: ReturnType<typeof vi.spyOn>): Record<string, unknown>[] =>
    spy.mock.calls.map((call: unknown[]) => {
      expect(call).toHaveLength(1)
      const line = call[0] as string
      expect(typeof line).toBe('string')
      expect(line).not.toContain('\n')
      expect(line).not.toContain('\x1b[')
      return JSON.parse(line) as Record<string, unknown>
    })

  it('should write info as one JSON line with timestamp, level and message', () => {
    const logger = new Logger({ format: 'json' })
    logger.info('Server started')

    const [record] = records(consoleSpy.log)
    expect(record).toMatchObject({ level: 'info', message: 'Server started' })
    expect(new Date(record?.timestamp as string).toISOString()).toBe(record?.timestamp)
  })

  it('should format additional arguments into the message', () => {
    const logger = new Logger({ format: 'json' })
    logger.info('Removed %d email(s)', 3, { foo: 'bar' })

    expect(records(consoleSpy.log)[0]?.message).toBe("Removed 3 email(s) { foo: 'bar' }")
  })

  it('should keep the level of each method and the stderr routing', () => {
    const logger = new Logger({ format: 'json', verbose: true })
    logger.debug('a debug')
    logger.success('a success')
    logger.warn('a warning')
    logger.error('an error')

    expect(records(consoleSpy.log)).toMatchObject([
      { level: 'debug', message: 'a debug' },
      { level: 'info', message: 'a success' },
    ])
    expect(records(consoleSpy.warn)).toMatchObject([{ level: 'warn', message: 'a warning' }])
    expect(records(consoleSpy.error)).toMatchObject([{ level: 'error', message: 'an error' }])
  })

  it('should escape line breaks inside a message', () => {
    const logger = new Logger({ format: 'json' })
    logger.error('Configuration errors:\n  - smtp: invalid')

    expect(records(consoleSpy.error)[0]?.message).toBe('Configuration errors:\n  - smtp: invalid')
  })

  it('should write the banner as a single record', () => {
    const logger = new Logger({ format: 'json' })
    logger.banner(['MailDev', '  Version: 3.0.0'])

    expect(records(consoleSpy.log)).toMatchObject([
      { level: 'info', message: 'MailDev\n  Version: 3.0.0' },
    ])
  })

  it('should write a key-value pair as one record', () => {
    const logger = new Logger({ format: 'json' })
    logger.keyValue('Port', '1025')

    expect(records(consoleSpy.log)).toMatchObject([{ level: 'info', message: 'Port: 1025' }])
  })

  it('should write a received email as one record with its fields', () => {
    const logger = new Logger({ format: 'json' })
    logger.email('sender@test.com', 'recipient@test.com', 'Test Subject')

    expect(records(consoleSpy.log)).toMatchObject([
      {
        level: 'info',
        message: 'Received: sender@test.com -> recipient@test.com',
        from: 'sender@test.com',
        to: 'recipient@test.com',
        subject: 'Test Subject',
      },
    ])
  })

  it('should write email contents on a single line', () => {
    const logger = new Logger({ format: 'json' })
    const email = { subject: 'Test', text: 'line 1\nline 2', to: [{ address: 'a@test.com' }] }
    logger.emailContents(email)

    expect(records(consoleSpy.log)).toMatchObject([
      { level: 'info', message: 'Email contents', email },
    ])
  })

  it('should skip the blank spacer line', () => {
    const logger = new Logger({ format: 'json' })
    logger.info('')

    expect(consoleSpy.log).not.toHaveBeenCalled()
  })

  it('should still respect verbose and silent', () => {
    const logger = new Logger({ format: 'json' })
    logger.debug('hidden')
    expect(consoleSpy.log).not.toHaveBeenCalled()

    logger.configure({ silent: true })
    logger.info('hidden')
    logger.error('hidden')
    expect(consoleSpy.log).not.toHaveBeenCalled()
    expect(consoleSpy.error).not.toHaveBeenCalled()
  })

  it('should switch format with configure', () => {
    const logger = new Logger()
    logger.configure({ format: 'json' })
    logger.info('now json')
    expect(records(consoleSpy.log)[0]?.message).toBe('now json')

    logger.configure({ format: 'text' })
    logger.info('now text')
    expect(consoleSpy.log).toHaveBeenLastCalledWith('now text')
  })
})

describe('createLogger', () => {
  it('should create a Logger instance', () => {
    const logger = createLogger()
    expect(logger).toBeInstanceOf(Logger)
  })

  it('should pass options to Logger', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    const logger = createLogger({ verbose: true })
    logger.debug('test')
    expect(consoleSpy).toHaveBeenCalled()

    vi.restoreAllMocks()
  })
})
