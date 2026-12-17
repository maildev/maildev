# REST API

MailDev provides an easily consumable REST API. All routes are served under the
`/api` prefix at `http://localhost:1080` unless configured otherwise. If a
`--base-pathname` (or `basePathname`) is set, it is prepended to the prefix
(e.g. `/maildev/api`). All data is returned as JSON unless specified.

## Example email response

Get all emails:

$ curl 'http://localhost:1080/api/email'

Returns:

```json
[
  {
    "id": "XwgKAxto",
    "time": "2026-01-05T19:02:09.156Z",
    "read": false,
    "subject": "The ex-presidents are surfers",
    "from": [
      {
        "address": "angelo.pappas@fbi.gov",
        "name": "Angelo Pappas"
      }
    ],
    "to": [
      {
        "address": "johnny.utah@fbi.gov",
        "name": "Johnny Utah"
      }
    ],
    "cc": [],
    "date": "2026-01-05T19:02:09.000Z",
    "text": "The wax at the bank was surfer wax!!!",
    "html": "<!DOCTYPE html><html><head></head><body><p>The wax at the bank was surfer wax!!!</p></body></html>",
    "headers": {
      "content-type": "multipart/mixed; boundary=\"--_boundary\"",
      "from": "Angelo Pappas <angelo.pappas@fbi.gov>",
      "to": "Johnny Utah <johnny.utah@fbi.gov>",
      "subject": "The ex-presidents are surfers",
      "message-id": "<1412535729142-cc4cb0f1@fbi.gov>",
      "date": "Sun, 05 Jan 2026 19:02:09 +0000",
      "mime-version": "1.0"
    },
    "priority": "normal",
    "attachments": [
      {
        "filename": "attachment-1.txt",
        "generatedFileName": "attachment-1.txt",
        "contentType": "text/plain",
        "contentDisposition": "attachment",
        "contentId": "0958713110a99ea2afc3b117c9d5feb3@maildev",
        "size": 24
      }
    ],
    "envelope": {
      "from": { "address": "angelo.pappas@fbi.gov" },
      "to": [{ "address": "johnny.utah@fbi.gov" }],
      "host": "djf-3.local",
      "remoteAddress": "127.0.0.1"
    },
    "size": 1024,
    "sizeHuman": "1 KB",
    "relayedAt": "2026-01-05T19:05:11.482Z",
    "relayedTo": ["johnny.utah@fbi.gov"]
  }
]
```

`relayedAt` and `relayedTo` are only present once an email has been relayed to
the outgoing server (see the relay endpoint below); they are omitted for
messages that have never been relayed.

## Endpoints

All paths are relative to the `/api` prefix.

**GET /api/email/summary** - Get a page of email summaries, newest first
(see [Listing a large inbox](#listing-a-large-inbox))

**GET /api/email** - Get all emails (supports filtering and pagination)

**GET /api/email/:id** - Get a given email by id (marks it as read)

**DELETE /api/email/:id** - Delete a given email by id

**POST /api/email/delete** - Delete multiple emails by id

**DELETE /api/email/all** - Delete all emails

**PATCH /api/email/read-all** - Mark all emails as read (returns the count)

**GET /api/email/:id/html** - Get a given email's HTML body with embedded
attachments

**GET /api/email/:id/source** - Get the raw email source (RFC 822)

**GET /api/email/:id/download** - Download a given email as an `.eml` file

**GET /api/email/:id/attachment/:filename** - Get a given email's file
attachment

**POST /api/email/:id/relay/:relayTo?** - If configured, relay a given email to
its real "to" address, or to the optional `relayTo` recipient override. On
success the email records `relayedAt` (timestamp of the last successful relay)
and `relayedTo` (the recipients it was delivered to), returned by the endpoints
above. When a mail directory is configured (file storage), this status is
persisted to disk and survives a restart; with in-memory storage it is kept
only for the lifetime of the process.

**GET /api/reloadMailsFromDirectory** - Reload emails from the configured mail
directory

**GET /api/config** - Get the application configuration

**GET /api/healthz** - Health check

## Bulk Delete

The **POST /api/email/delete** endpoint deletes a specific set of emails in one
request. The request body must include an `ids` array.

```json
{
  "ids": ["XwgKAxto", "29wQJq2q"]
}
```

It returns the IDs that were deleted and any IDs that were not found:

```json
{
  "deleted": ["XwgKAxto"],
  "notFound": ["29wQJq2q"]
}
```

## Real-time updates

In addition to the REST API, the web server exposes a [Socket.IO](https://socket.io/)
endpoint at `/socket.io` for real-time notifications. It emits a `newMail` event
when an email arrives and a `deleteMail` event when one is removed.

The `newMail` payload is a summary (the same shape as
**GET /api/email/summary** returns), not the full email — fetch
**GET /api/email/:id** if you need the body.

## Listing a large inbox

**GET /api/email** returns every email in full, bodies included. That is
convenient for a handful of messages and expensive for thousands: a 10,000
email inbox serialises to well over 100 MB.

**GET /api/email/summary** returns a bounded page of summaries instead — no
`html`, `text` or `headers` — along with the counts needed to paginate. This is
what the web interface uses.

```plaintext
GET /api/email/summary?skip=0&limit=50&search=welcome&sort=desc&unread=true
```

| Parameter | Default | Description                                     |
| --------- | ------- | ----------------------------------------------- |
| `skip`    | `0`     | Matching emails to skip                         |
| `limit`   | `50`    | Page size, clamped to 200                       |
| `search`  | —       | Text and [search operators](#search-operators)  |
| `sort`    | `desc`  | `desc` for newest first, `asc` for oldest first |
| `unread`  | —       | `true` to return only unread emails             |

```json
{
  "items": [
    {
      "id": "abc123",
      "time": "2026-07-27T09:12:44.000Z",
      "read": false,
      "subject": "The ex-presidents are surfers",
      "size": 3072,
      "sizeHuman": "3 KB",
      "from": [{ "address": "angelo.pappas@fbi.gov", "name": "Angelo Pappas" }],
      "to": [{ "address": "johnny.utah@fbi.gov", "name": "Johnny Utah" }],
      "attachmentCount": 1,
      "preview": "The wax at the bank was surfer wax!!!"
    }
  ],
  "total": 1024,
  "storeTotal": 1024,
  "unread": 17,
  "skip": 0,
  "limit": 50
}
```

`total` counts the emails matching `search`; `storeTotal` and `unread` describe
the whole store and ignore the search.

### Search operators

`search` is a list of terms separated by whitespace. An email matches when every
term matches. An empty search matches every email. The search box in the web
interface accepts the same syntax.

| Term                | Matches emails                                                   |
| ------------------- | ---------------------------------------------------------------- |
| `welcome`           | with the text in the subject, From, To, Cc or plain text body    |
| `from:alice`        | with the text in the address or display name of a From address   |
| `to:bob`            | with the text in the address or display name of a To or Cc entry |
| `subject:invoice`   | with the text in the subject                                     |
| `body:unsubscribe`  | with the text in the plain text body                             |
| `is:read`           | that have been read. `is:unread` is the opposite                 |
| `has:attachment`    | with at least one attachment                                     |
| `larger:100kb`      | strictly larger than the size                                    |
| `smaller:1mb`       | strictly smaller than the size                                   |
| `before:2026-01-31` | received before the start of that day                            |
| `after:2026-01-31`  | received at or after the start of that day                       |

- Text matches are case-insensitive and match anywhere in the field. Operator
  names, `is:` and `has:` values and size units are case-insensitive too.
- Double quotes keep whitespace together: `"password reset"` or
  `subject:"password reset"`. Spaces inside the quotes count, the quotes
  themselves are not part of the text. A missing closing quote extends to the
  end of the search. A term that starts with a quote is always plain text, so
  `"from:alice"` looks for that literal text.
- A leading `-` negates any term: `-from:alice`, `-"password reset"`,
  `-is:read`. A `-` on its own is plain text.
- Sizes are whole numbers with an optional unit: `b`, `kb` or `mb`. Without a
  unit the size is in bytes. 1 kb is 1024 bytes and 1 mb is 1024 kb.
- Dates are calendar days in UTC, written as `YYYY-MM-DD`.
- A term with an unknown operator, an empty value or a value that is not valid
  for its operator is plain text. `https://example.com`, `larger:huge` and
  `before:2026-02-30` look for exactly what was typed.

## Pagination

The **GET /api/email** endpoint allows for simple skip/limit pagination.

```plaintext
GET /api/email?skip=10&limit=25
```

Without `limit` it returns every email from `skip` onwards. Emails come back in
arrival order unless `sort` is given, in which case they are ordered by received
time — `sort=desc` for newest first, `sort=asc` for oldest first. Combine it with
`limit` to fetch the most recent emails:

```plaintext
GET /api/email?limit=25&sort=desc
```

## Filtering

The **GET /api/email** endpoint allows simple filtering. Any query parameter
that isn't a reserved keyword (`skip`, `limit`) is treated as an exact-match filter
against a field of the returned email. Nested fields can be addressed with dot
syntax (`from.address=value`).

For example:

`GET /api/email?subject=Big wave coming # only emails with the exact subject`

`GET /api/email?from.address=angelo.pappas@fbi.gov # only emails from this sender`

`GET /api/email?read=false&subject=test # only unread emails with the exact subject`
