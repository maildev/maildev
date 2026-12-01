/**
 * @maildev/api - Amazon SES emulation
 *
 * MailDev's inbox is normally filled over SMTP. Applications built against the
 * Amazon SES SDKs send over HTTPS instead, so this module implements the small
 * slice of the SES APIs needed to point such an application at MailDev:
 * `SendEmail` and `SendRawEmail`, in both the SES v1 (Query/XML) and SES v2
 * (REST/JSON) flavours.
 *
 * Everything is served under `<basePath>/ses`:
 *
 *   POST /ses/                          SES v1 Query API
 *   POST /ses/v2/email/outbound-emails  SES v2 SendEmail
 *
 * Both flavours hand the message to `SMTPServer.receiveEmail()`, which runs it
 * through the same parse, attachment and storage path as SMTP mail — so SES
 * messages appear in the web UI, fire the `new` event, and can be relayed like
 * anything else.
 */

import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { parseEmailBuffer, type SMTPServer } from '@maildev/smtp'
import type { SESCredentials } from './types.js'

/** XML namespace used by the SES v1 Query API responses */
const SES_NAMESPACE = 'http://ses.amazonaws.com/doc/2010-12-01/'

/** Path the SES v2 SDKs post to, relative to the SES mount point */
const V2_OUTBOUND_PATH = '/v2/email/outbound-emails'

/**
 * Upper bound on a request body
 *
 * `SendRawEmail` carries the message base64-encoded, which adds a third on top
 * of the raw size, so this has to be generous compared with a typical message.
 */
const DEFAULT_BODY_LIMIT = 50 * 1024 * 1024

/**
 * Amazon SES route options
 */
export interface SESRoutesOptions {
  /** Base path the API is mounted under, e.g. '' or '/maildev' */
  basePath: string
  /** The SMTP server that receives the parsed messages */
  getSMTPServer: () => SMTPServer | undefined
  /** Maximum accepted request size in bytes */
  bodyLimit?: number
  /** When set, requests must present this access key id */
  credentials?: SESCredentials
}

/**
 * A request-level failure, rendered in whichever format the caller speaks
 */
class SESError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400
  ) {
    super(message)
    this.name = 'SESError'
  }
}

/** A validated message ready to be composed and stored */
interface StructuredMail {
  source: string
  to: string[]
  cc: string[]
  bcc: string[]
  replyTo: string[]
  returnPath: string | undefined
  subject: string
  text: string | undefined
  html: string | undefined
  headers: Array<{ name: string; value: string }>
}

/** A pre-built message ready to be stored */
interface RawMail {
  data: Buffer
  from: string | undefined
  recipients: string[]
}

/** One SES v2 `SendEmail` request body, limited to the fields MailDev reads */
interface SESv2SendEmailRequest {
  FromEmailAddress?: unknown
  Destination?: {
    ToAddresses?: unknown
    CcAddresses?: unknown
    BccAddresses?: unknown
  }
  ReplyToAddresses?: unknown
  Content?: {
    Simple?: {
      Subject?: { Data?: unknown }
      Body?: {
        Text?: { Data?: unknown }
        Html?: { Data?: unknown }
      }
      Headers?: unknown
    }
    Raw?: { Data?: unknown }
    Template?: unknown
  }
}

/**
 * Register the SES endpoints
 *
 * Encapsulated in its own Fastify context so the form content-type parser and
 * the error format stay scoped to these routes.
 */
export function registerSESRoutes(app: FastifyInstance, options: SESRoutesOptions): void {
  app.register(async (instance) => {
    const sesPath = `${options.basePath}/ses`
    const bodyLimit = options.bodyLimit ?? DEFAULT_BODY_LIMIT

    instance.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_request, body, done) => {
        done(null, body)
      }
    )

    // Body-too-large and other Fastify-level failures happen before the route
    // handler, but SDK clients still expect the service's own error format.
    instance.setErrorHandler((error: FastifyError, request, reply) => {
      const requestId = randomUUID()
      const isV2 = isV2Request(request)

      setSESHeaders(reply, requestId)
      const statusCode = error.statusCode ?? 500

      if (isV2) {
        return reply.status(statusCode).send(v2Error(statusCode, error.message, reply))
      }

      const code = statusCode === 413 ? 'InvalidParameterValue' : 'InternalFailure'
      reply.type('text/xml; charset=utf-8')
      return reply.status(statusCode).send(xmlError(code, error.message, requestId))
    })

    const v1Handler = async (request: FastifyRequest, reply: FastifyReply) => {
      const requestId = randomUUID()
      setSESHeaders(reply, requestId)
      reply.type('text/xml; charset=utf-8')

      const params = new URLSearchParams(typeof request.body === 'string' ? request.body : '')
      const action = params.get('Action')

      try {
        requireSESCredentials(request, options, false)
        switch (action) {
          case 'SendEmail':
            return reply.send(
              xmlSuccess(
                'SendEmail',
                await sendStructured(requireSMTP(options), mailFromParams(params)),
                requestId
              )
            )
          case 'SendRawEmail':
            return reply.send(
              xmlSuccess(
                'SendRawEmail',
                await sendRaw(requireSMTP(options), rawFromParams(params)),
                requestId
              )
            )
          default:
            throw new SESError(
              'InvalidAction',
              action
                ? `The action ${action} is not supported by MailDev`
                : 'Missing required parameter: Action'
            )
        }
      } catch (error) {
        const sesError = toSESError(error)
        request.log.error(error)
        return reply
          .status(sesError.statusCode)
          .send(xmlError(sesError.code, sesError.message, requestId))
      }
    }

    const v2Handler = async (request: FastifyRequest, reply: FastifyReply) => {
      const requestId = randomUUID()
      setSESHeaders(reply, requestId)

      try {
        requireSESCredentials(request, options, true)
        const body = parseJSONBody(request.body)
        const content = body.Content

        if (!content || typeof content !== 'object') {
          throw new SESError('BadRequestException', 'Missing required parameter: Content')
        }

        let messageId: string
        if (content.Raw !== undefined) {
          messageId = await sendRaw(requireSMTP(options), rawFromV2(body, content.Raw))
        } else if (content.Simple !== undefined) {
          messageId = await sendStructured(requireSMTP(options), mailFromV2(body, content.Simple))
        } else if (content.Template !== undefined) {
          throw new SESError('BadRequestException', 'Content.Template is not supported by MailDev')
        } else {
          throw new SESError('BadRequestException', 'Content must contain Simple, Raw or Template')
        }

        return reply.send({ MessageId: messageId })
      } catch (error) {
        const sesError = toSESError(error)
        request.log.error(error)
        return reply
          .status(sesError.statusCode)
          .send(
            v2Error(
              sesError.statusCode,
              sesError.message,
              reply,
              sesError.statusCode === 403 ? sesError.code : undefined
            )
          )
      }
    }

    // The v1 query protocol has no path of its own; clients point their
    // endpoint at the mount point and post to its root. Both spellings are
    // accepted because SDKs differ on whether they keep the trailing slash.
    for (const path of [sesPath, `${sesPath}/`]) {
      instance.post(path, { bodyLimit }, v1Handler)
    }

    for (const path of [`${sesPath}${V2_OUTBOUND_PATH}`, `${sesPath}${V2_OUTBOUND_PATH}/`]) {
      instance.post(path, { bodyLimit }, v2Handler)
    }

    // Anything else under the SES mount point is an operation MailDev doesn't
    // implement. Answer in the caller's format instead of a generic 404.
    instance.all(`${sesPath}/*`, async (request, reply) => {
      const requestId = randomUUID()
      const isV2 = isV2Request(request)
      const message = `${request.method} ${request.url} is not implemented by MailDev. Only SendEmail and SendRawEmail are supported.`

      setSESHeaders(reply, requestId)

      if (isV2) {
        return reply.status(400).send(v2Error(400, message, reply))
      }

      reply.type('text/xml; charset=utf-8')
      return reply.status(400).send(xmlError('InvalidAction', message, requestId))
    })
  })
}

/** Extracts `<id>` from a SigV4 `Credential=<id>/<date>/...` header value */
const CREDENTIAL_PATTERN = /Credential=([^,\s]+)/

/**
 * Enforce the configured SES access key id
 *
 * AWS SDKs sign every request with SigV4, so the identifier is always in the
 * Authorization header (`Credential=<id>/<date>/<region>/<service>/...`).
 * MailDev checks that identifier only: the secret is what the client signs
 * with, and a local emulator has no reason to re-derive the signature.
 */
function requireSESCredentials(
  request: FastifyRequest,
  options: SESRoutesOptions,
  isV2: boolean
): void {
  const credentials = options.credentials
  if (!credentials) {
    return
  }

  const header = request.headers.authorization
  const presented =
    typeof header === 'string' ? CREDENTIAL_PATTERN.exec(header)?.[1]?.split('/')[0] : undefined

  if (!presented) {
    throw new SESError(
      isV2 ? 'UnrecognizedClientException' : 'MissingAuthenticationToken',
      'Request is missing AWS credentials. Configure the client with the SES access key id MailDev expects.',
      403
    )
  }

  if (presented !== credentials.keyId) {
    throw new SESError(
      isV2 ? 'UnrecognizedClientException' : 'InvalidClientTokenId',
      'The security token included in the request is invalid.',
      403
    )
  }
}

/**
 * Get the SMTP server, or fail the request when MailDev runs without one
 */
function requireSMTP(options: SESRoutesOptions): SMTPServer {
  const smtp = options.getSMTPServer()
  if (!smtp) {
    throw new SESError(
      'ServiceUnavailable',
      'MailDev was started without an SMTP server, so SES messages cannot be stored',
      503
    )
  }
  return smtp
}

/**
 * Validate and compose an SES v1 `SendEmail` request
 */
function mailFromParams(params: URLSearchParams): StructuredMail {
  const text = params.get('Message.Body.Text.Data') ?? undefined
  const html = params.get('Message.Body.Html.Data') ?? undefined

  if (text === undefined && html === undefined) {
    throw new SESError('InvalidParameterValue', 'Message.Body must contain Text.Data or Html.Data')
  }

  return {
    source: required(params.get('Source'), 'Source'),
    to: members(params, 'Destination.ToAddresses'),
    cc: members(params, 'Destination.CcAddresses'),
    bcc: members(params, 'Destination.BccAddresses'),
    replyTo: members(params, 'ReplyToAddresses'),
    returnPath: params.get('ReturnPath') || undefined,
    subject: required(params.get('Message.Subject.Data'), 'Message.Subject.Data'),
    text,
    html,
    headers: [],
  }
}

/**
 * Validate and decode an SES v1 `SendRawEmail` request
 */
function rawFromParams(params: URLSearchParams): RawMail {
  return {
    data: decodeBase64(required(params.get('RawMessage.Data'), 'RawMessage.Data')),
    from: params.get('Source') || params.get('ReturnPath') || undefined,
    recipients: [
      ...members(params, 'Destinations'),
      ...members(params, 'Destination.ToAddresses'),
      ...members(params, 'Destination.CcAddresses'),
      ...members(params, 'Destination.BccAddresses'),
    ],
  }
}

/**
 * Validate an SES v2 `SendEmail` request whose content is `Simple`
 */
function mailFromV2(
  body: SESv2SendEmailRequest,
  simple: NonNullable<NonNullable<SESv2SendEmailRequest['Content']>['Simple']>
): StructuredMail {
  const text = optionalString(simple.Body?.Text?.Data, 'Content.Simple.Body.Text.Data')
  const html = optionalString(simple.Body?.Html?.Data, 'Content.Simple.Body.Html.Data')

  if (text === undefined && html === undefined) {
    throw new SESError('BadRequestException', 'Content.Simple.Body must contain Text or Html')
  }

  return {
    source: required(optionalString(body.FromEmailAddress, 'FromEmailAddress'), 'FromEmailAddress'),
    to: stringList(body.Destination?.ToAddresses, 'Destination.ToAddresses'),
    cc: stringList(body.Destination?.CcAddresses, 'Destination.CcAddresses'),
    bcc: stringList(body.Destination?.BccAddresses, 'Destination.BccAddresses'),
    replyTo: stringList(body.ReplyToAddresses, 'ReplyToAddresses'),
    returnPath: undefined,
    subject: required(
      optionalString(simple.Subject?.Data, 'Content.Simple.Subject.Data'),
      'Content.Simple.Subject.Data'
    ),
    text,
    html,
    headers: v2Headers(simple.Headers),
  }
}

/**
 * Validate an SES v2 `SendEmail` request whose content is `Raw`
 */
function rawFromV2(
  body: SESv2SendEmailRequest,
  raw: NonNullable<NonNullable<SESv2SendEmailRequest['Content']>['Raw']>
): RawMail {
  const encoded = required(optionalString(raw.Data, 'Content.Raw.Data'), 'Content.Raw.Data')

  return {
    data: decodeBase64(encoded),
    from: optionalString(body.FromEmailAddress, 'FromEmailAddress'),
    recipients: [
      ...stringList(body.Destination?.ToAddresses, 'Destination.ToAddresses'),
      ...stringList(body.Destination?.CcAddresses, 'Destination.CcAddresses'),
      ...stringList(body.Destination?.BccAddresses, 'Destination.BccAddresses'),
    ],
  }
}

/**
 * Compose a structured message and store it
 */
async function sendStructured(smtp: SMTPServer, mail: StructuredMail): Promise<string> {
  const recipients = [...mail.to, ...mail.cc, ...mail.bcc]

  if (recipients.length === 0) {
    throw new SESError('InvalidParameterValue', 'Destination must contain at least one recipient')
  }

  const message = composeMessage(mail)
  const returnPath = mail.returnPath || mail.source

  return smtp.receiveEmail(Readable.from([Buffer.from(message, 'utf8')]), {
    from: envelopeAddress(returnPath),
    to: recipients.map(envelopeAddress),
    host: 'ses',
    remoteAddress: 'ses',
  })
}

/**
 * Store a pre-built message, deriving the envelope from its headers when the
 * request didn't say where the mail goes
 */
async function sendRaw(smtp: SMTPServer, mail: RawMail): Promise<string> {
  let from = mail.from ?? ''
  let recipients = mail.recipients

  if (recipients.length === 0 || from === '') {
    const parsed = await parseEmailBuffer(mail.data)
    from ||= parsed.from?.[0]?.address ?? ''
    if (recipients.length === 0) {
      recipients = [...(parsed.to ?? []), ...(parsed.cc ?? []), ...(parsed.bcc ?? [])].map(
        (address) => address.address
      )
    }
  }

  if (recipients.length === 0) {
    throw new SESError(
      'InvalidParameterValue',
      'SendRawEmail requires Destinations or a message with To, Cc or Bcc headers'
    )
  }

  return smtp.receiveEmail(Readable.from([mail.data]), {
    from: from ? envelopeAddress(from) : null,
    to: recipients.map(envelopeAddress),
    host: 'ses',
    remoteAddress: 'ses',
  })
}

/**
 * Compose a MIME message from a structured request
 *
 * Bodies are base64 encoded so any content survives the trip, and a text+HTML
 * pair becomes `multipart/alternative` the way SES would deliver it.
 */
function composeMessage(mail: StructuredMail): string {
  const headers = [
    `From: ${header('From', mail.source)}`,
    ...(mail.to.length > 0
      ? [`To: ${mail.to.map((value) => header('To', value)).join(', ')}`]
      : []),
    ...(mail.cc.length > 0
      ? [`Cc: ${mail.cc.map((value) => header('Cc', value)).join(', ')}`]
      : []),
    ...(mail.replyTo.length > 0
      ? [`Reply-To: ${mail.replyTo.map((value) => header('Reply-To', value)).join(', ')}`]
      : []),
    ...mail.headers.map((extra) => `${headerName(extra.name)}: ${header(extra.name, extra.value)}`),
    `Subject: ${encodeSubject(mail.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@maildev>`,
    'MIME-Version: 1.0',
  ]

  if (mail.text !== undefined && mail.html !== undefined) {
    const boundary = `maildev-${randomUUID()}`
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Body(mail.text),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Body(mail.html),
      `--${boundary}--`,
      '',
    ].join('\r\n')
  }

  return [
    ...headers,
    `Content-Type: ${mail.html !== undefined ? 'text/html' : 'text/plain'}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(mail.html ?? mail.text ?? ''),
    '',
  ].join('\r\n')
}

/**
 * Parse a JSON request body, which the default Fastify parser has already
 * decoded but not validated
 */
function parseJSONBody(body: unknown): SESv2SendEmailRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SESError('BadRequestException', 'Request body must be a JSON object')
  }
  return body as SESv2SendEmailRequest
}

/**
 * Read a v1 `prefix.member.N` list, in order
 */
function members(params: URLSearchParams, prefix: string): string[] {
  const values: string[] = []

  for (let index = 1; ; index += 1) {
    const value = params.get(`${prefix}.member.${index}`)
    if (value === null) {
      break
    }
    values.push(value)
  }

  return values
}

/**
 * Read a v2 JSON string list
 */
function stringList(value: unknown, name: string): string[] {
  if (value === undefined || value === null) {
    return []
  }

  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new SESError('BadRequestException', `${name} must be an array of strings`)
  }

  return value as string[]
}

/**
 * Read a v2 `Content.Simple.Headers` list
 */
function v2Headers(value: unknown): Array<{ name: string; value: string }> {
  if (value === undefined || value === null) {
    return []
  }

  if (!Array.isArray(value)) {
    throw new SESError('BadRequestException', 'Content.Simple.Headers must be an array')
  }

  return value.map((entry) => {
    const headerEntry = entry as { Name?: unknown; Value?: unknown }
    return {
      name: required(optionalString(headerEntry?.Name, 'Headers.Name'), 'Headers.Name'),
      value: required(optionalString(headerEntry?.Value, 'Headers.Value'), 'Headers.Value'),
    }
  })
}

/**
 * Read an optional string, rejecting values of the wrong type
 */
function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined
  }

  if (typeof value !== 'string') {
    throw new SESError('BadRequestException', `${name} must be a string`)
  }

  return value
}

/**
 * Read a value that must be present
 */
function required(value: string | null | undefined, name: string): string {
  if (value === null || value === undefined || value === '') {
    throw new SESError('InvalidParameterValue', `Missing required parameter: ${name}`)
  }
  return value
}

/**
 * Decode a base64 payload, rejecting anything that isn't base64
 */
function decodeBase64(value: string): Buffer {
  const encoded = value.replace(/\s+/g, '')

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new SESError('InvalidParameterValue', 'Raw message data must be base64 encoded')
  }

  const buffer = Buffer.from(encoded, 'base64')
  if (buffer.length === 0) {
    throw new SESError('InvalidParameterValue', 'Raw message data is empty')
  }

  return buffer
}

/**
 * Reduce `Name <address@example.com>` to the bare address an envelope needs
 */
function envelopeAddress(value: string): string {
  const address = (/<([^>]+)>/.exec(value)?.[1] ?? value).trim()

  if (!address.includes('@')) {
    throw new SESError('InvalidParameterValue', `Invalid email address: ${value}`)
  }

  return address
}

/**
 * Reject a header name carrying line breaks or separators
 */
function headerName(name: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(name)) {
    throw new SESError('InvalidParameterValue', `Invalid header name: ${name}`)
  }
  return name
}

/**
 * Reject header values carrying line breaks, which would let a caller inject
 * extra headers into the composed message.
 */
function header(name: string, value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new SESError('InvalidParameterValue', `${name} must not contain line breaks`)
  }
  return value
}

/**
 * RFC 2047 encode a header value when it is not plain ASCII
 */
function encodeSubject(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) {
    return value
  }
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

/**
 * Base64 a body with CRLF line breaks, as MIME requires
 */
function base64Body(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n')
}

/**
 * Whether a request is aimed at the SES v2 routes, which use JSON errors
 */
function isV2Request(request: FastifyRequest): boolean {
  return request.url.includes('/ses/v2/')
}

/**
 * Set the request ID headers the AWS SDKs read
 */
function setSESHeaders(reply: FastifyReply, requestId: string): void {
  reply.header('x-amzn-RequestId', requestId)
  reply.header('x-amz-request-id', requestId)
}

/**
 * Successful SES v1 `<Action>Response` document
 */
function xmlSuccess(action: string, messageId: string, requestId: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<${action}Response xmlns="${SES_NAMESPACE}">
  <${action}Result>
    <MessageId>${escapeXml(messageId)}</MessageId>
  </${action}Result>
  <ResponseMetadata>
    <RequestId>${escapeXml(requestId)}</RequestId>
  </ResponseMetadata>
</${action}Response>`
}

/**
 * SES v1 `<ErrorResponse>` document
 */
function xmlError(code: string, message: string, requestId: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ErrorResponse xmlns="${SES_NAMESPACE}">
  <Error>
    <Type>Sender</Type>
    <Code>${escapeXml(code)}</Code>
    <Message>${escapeXml(message)}</Message>
  </Error>
  <RequestId>${escapeXml(requestId)}</RequestId>
</ErrorResponse>`
}

/**
 * SES v2 JSON error
 *
 * The v2 protocol carries the error code in `x-amzn-errortype` and the message
 * in the body; the SDKs prefer modelled codes such as `BadRequestException`.
 */
function v2Error(
  statusCode: number,
  message: string,
  reply: FastifyReply,
  code?: string
): { message: string } {
  reply.header(
    'x-amzn-errortype',
    code ?? (statusCode >= 500 ? 'InternalFailure' : 'BadRequestException')
  )
  return { message }
}

/**
 * Normalize anything thrown by a handler into an SESError
 */
function toSESError(error: unknown): SESError {
  if (error instanceof SESError) {
    return error
  }

  return new SESError(
    'InternalFailure',
    error instanceof Error ? error.message : 'Unknown error',
    500
  )
}

/**
 * Escape the characters that are not legal in XML text
 */
function escapeXml(value: string): string {
  const entities: Record<string, string> = {
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  }

  return value.replace(/[<>&'"]/g, (character) => entities[character] ?? character)
}
