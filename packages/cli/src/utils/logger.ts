/**
 * MailDev CLI Logger
 *
 * Logging utility that respects verbose/silent configuration
 */

import { format as formatMessage } from 'node:util'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Log output format: human-readable text, or one JSON object per line
 */
export type LogFormat = 'text' | 'json'

/**
 * Supported log formats
 */
export const LOG_FORMATS: readonly LogFormat[] = ['text', 'json']

export interface LoggerOptions {
  verbose?: boolean
  silent?: boolean
  format?: LogFormat
}

/**
 * ANSI color codes for terminal output
 */
const COLORS = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
} as const

/**
 * Check if colors should be used (TTY and not NO_COLOR)
 */
function useColors(): boolean {
  return (
    process.stdout.isTTY === true &&
    !process.env.NO_COLOR &&
    process.env.FORCE_COLOR !== '0'
  )
}

/**
 * Apply color if colors are enabled
 */
function color(text: string, colorCode: keyof typeof COLORS): string {
  if (!useColors()) return text
  return `${COLORS[colorCode]}${text}${COLORS.reset}`
}

/**
 * CLI Logger class
 */
export class Logger {
  private verbose: boolean
  private silent: boolean
  private format: LogFormat

  constructor(options: LoggerOptions = {}) {
    this.verbose = options.verbose ?? false
    this.silent = options.silent ?? false
    this.format = options.format ?? 'text'
  }

  /**
   * Update logger options
   */
  configure(options: LoggerOptions): void {
    if (options.verbose !== undefined) this.verbose = options.verbose
    if (options.silent !== undefined) this.silent = options.silent
    if (options.format !== undefined) this.format = options.format
  }

  /**
   * Whether records are written as single-line JSON
   */
  private get json(): boolean {
    return this.format === 'json'
  }

  /**
   * Write one log record as a single line of JSON
   *
   * The message and its arguments are formatted like console.log formats
   * them. Warnings and errors go to stderr, as in text mode.
   */
  private writeJson(
    level: LogLevel,
    message: string,
    args: unknown[] = [],
    fields: Record<string, unknown> = {}
  ): void {
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message: args.length > 0 ? formatMessage(message, ...args) : message,
      ...fields,
    })
    if (level === 'warn') {
      console.warn(line)
    } else if (level === 'error') {
      console.error(line)
    } else {
      console.log(line)
    }
  }

  /**
   * Log debug message (only in verbose mode)
   */
  debug(message: string, ...args: unknown[]): void {
    if (this.silent || !this.verbose) return
    if (this.json) return this.writeJson('debug', message, args)
    console.log(color(`[debug] ${message}`, 'dim'), ...args)
  }

  /**
   * Log info message
   */
  info(message: string, ...args: unknown[]): void {
    if (this.silent) return
    if (this.json) {
      // An empty info() call is a blank spacer line in text mode
      if (message === '' && args.length === 0) return
      return this.writeJson('info', message, args)
    }
    console.log(message, ...args)
  }

  /**
   * Log success message
   */
  success(message: string, ...args: unknown[]): void {
    if (this.silent) return
    if (this.json) return this.writeJson('info', message, args)
    console.log(color(message, 'green'), ...args)
  }

  /**
   * Log warning message
   */
  warn(message: string, ...args: unknown[]): void {
    if (this.silent) return
    if (this.json) return this.writeJson('warn', message, args)
    console.warn(color(`Warning: ${message}`, 'yellow'), ...args)
  }

  /**
   * Log error message (always shown unless silent)
   */
  error(message: string, ...args: unknown[]): void {
    if (this.silent) return
    if (this.json) return this.writeJson('error', message, args)
    console.error(color(`Error: ${message}`, 'red'), ...args)
  }

  /**
   * Log server startup banner
   */
  banner(lines: string[]): void {
    if (this.silent) return
    if (this.json) return this.writeJson('info', lines.join('\n'))
    console.log()
    for (const line of lines) {
      console.log(line)
    }
    console.log()
  }

  /**
   * Log a key-value pair
   */
  keyValue(key: string, value: string): void {
    if (this.silent) return
    if (this.json) return this.writeJson('info', `${key}: ${value}`)
    console.log(`  ${color(key + ':', 'cyan')} ${value}`)
  }

  /**
   * Log incoming email
   */
  email(from: string, to: string, subject: string): void {
    if (this.silent) return
    if (this.json) {
      return this.writeJson('info', `Received: ${from} -> ${to}`, [], { from, to, subject })
    }
    const timestamp = new Date().toISOString().replace('T', ' ').split('.')[0] ?? ''
    console.log(
      `${color(timestamp, 'dim')} ${color('Received:', 'green')} ${from} -> ${to}`
    )
    console.log(`  ${color('Subject:', 'cyan')} ${subject}`)
  }

  /**
   * Log email contents (JSON) if enabled
   */
  emailContents(email: unknown): void {
    if (this.silent) return
    if (this.json) return this.writeJson('info', 'Email contents', [], { email })
    console.log(color('Email contents:', 'dim'))
    console.log(JSON.stringify(email, null, 2))
  }
}

/**
 * Global logger instance
 */
export const logger = new Logger()

/**
 * Create a new logger instance
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  return new Logger(options)
}
