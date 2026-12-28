/**
 * @maildev/smtp - Email Parser
 *
 * Promise-based wrapper around mailparser for parsing email content.
 */

import libmime from 'libmime'
import { simpleParser } from 'mailparser'
import type { ParsedMail, Attachment as MailparserAttachment, AddressObject, EmailAddress } from 'mailparser'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { normalizeContentId } from './attachments.js'
import type { ParsedEmail, ParsedAttachment, Address } from './types.js'

/**
 * Parse an email from a file path
 * @param emlPath - Path to the .eml file
 * @returns Parsed email object
 */
export async function parseEmailFile(emlPath: string): Promise<ParsedEmail> {
  const stream = createReadStream(emlPath)
  return parseEmailStream(stream)
}

/**
 * Parse an email from a readable stream
 * @param stream - Readable stream containing email data
 * @returns Parsed email object
 */
export async function parseEmailStream(stream: Readable): Promise<ParsedEmail> {
  const parsed = await simpleParser(stream)
  return transformParsedMail(parsed)
}

/**
 * Parse an email from a buffer or string
 * @param source - Buffer or string containing email data
 * @returns Parsed email object
 */
export async function parseEmailBuffer(source: Buffer | string): Promise<ParsedEmail> {
  const parsed = await simpleParser(source)
  return transformParsedMail(parsed)
}

/**
 * Transform mailparser output to our internal ParsedEmail format
 */
function transformParsedMail(parsed: ParsedMail): ParsedEmail {
  // Mailparser normalizes X-Priority, Importance and related headers here.
  const priority = parsed.headers.get('priority')
  return {
    subject: parsed.subject,
    from: transformAddressObject(parsed.from),
    to: transformAddressField(parsed.to),
    cc: transformAddressField(parsed.cc),
    bcc: transformAddressField(parsed.bcc),
    replyTo: transformAddressObject(parsed.replyTo),
    date: parsed.date,
    html: parsed.html || undefined,
    text: parsed.text,
    headers: transformHeaders(parsed),
    messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    priority: priority === 'high' || priority === 'normal' || priority === 'low' ? priority : undefined,
    attachments: parsed.attachments?.map(transformAttachment),
  }
}

/**
 * Transform headers to strings.
 *
 * Mailparser returns addresses, dates, Content-Type, DKIM-Signature and List-* as
 * objects, so the values of those headers are read from the raw header lines.
 */
function transformHeaders({ headers, headerLines }: ParsedMail): Map<string, string | string[]> | undefined {
  if (!headers) {
    return undefined
  }

  const result = new Map<string, string | string[]>()
  headers.forEach((value, key) => {
    if (typeof value === 'string') {
      result.set(key, value)
    } else if (Array.isArray(value)) {
      // Filter array to only include strings
      const stringValues = value.filter((v): v is string => typeof v === 'string')
      if (stringValues.length > 0) {
        result.set(key, stringValues)
      }
    }
  })

  const rawValues = new Map<string, string[]>()
  for (const { key, line } of headerLines) {
    if (!key || result.has(key)) {
      continue
    }
    const values = rawValues.get(key)
    if (values) {
      values.push(readHeaderLine(line))
    } else {
      rawValues.set(key, [readHeaderLine(line)])
    }
  }
  rawValues.forEach((values, key) => {
    result.set(key, values.length === 1 ? values[0]! : values)
  })
  return result
}

/**
 * Read the value of a raw header line, unfolded and with its encoded words decoded
 */
function readHeaderLine(line: string): string {
  // Mailparser keeps the bytes of the line as a binary string
  const value = Buffer.from(libmime.decodeHeader(line).value, 'binary').toString()
  try {
    return libmime.decodeWords(value)
  } catch {
    return value
  }
}

/**
 * Transform address object (single) to array of addresses
 */
function transformAddressObject(
  addressObj: AddressObject | undefined
): Address[] | undefined {
  if (!addressObj) {
    return undefined
  }

  return addressObj.value.map((addr: EmailAddress) => ({
    address: addr.address || '',
    name: addr.name || '',
  }))
}

/**
 * Transform address field which can be single or array
 */
function transformAddressField(
  addressField: AddressObject | AddressObject[] | undefined
): Address[] | undefined {
  if (!addressField) {
    return undefined
  }

  if (Array.isArray(addressField)) {
    return addressField.flatMap((obj: AddressObject) =>
      obj.value.map((addr: EmailAddress) => ({
        address: addr.address || '',
        name: addr.name || '',
      }))
    )
  }

  return addressField.value.map((addr: EmailAddress) => ({
    address: addr.address || '',
    name: addr.name || '',
  }))
}

/**
 * Transform mailparser attachment to our internal format
 */
function transformAttachment(attachment: MailparserAttachment): ParsedAttachment {
  return {
    filename: attachment.filename,
    contentType: attachment.contentType,
    contentDisposition: attachment.contentDisposition,
    contentId: attachment.contentId
      ? normalizeContentId(attachment.contentId)
      : attachment.contentId,
    size: attachment.size,
    content: attachment.content,
    checksum: attachment.checksum,
    headers: transformAttachmentHeaders(attachment.headers),
  }
}

/**
 * Transform attachment headers to simple Map<string, string>
 */
function transformAttachmentHeaders(
  headers: MailparserAttachment['headers']
): Map<string, string> | undefined {
  if (!headers) {
    return undefined
  }

  const result = new Map<string, string>()
  headers.forEach((value, key) => {
    if (typeof value === 'string') {
      result.set(key, value)
    }
  })
  return result
}

export { ParsedEmail, ParsedAttachment }
