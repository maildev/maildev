---
'@maildev/smtp': patch
'maildev': patch
---

Add `--outgoing-ignore-tls` / `MAILDEV_OUTGOING_IGNORE_TLS` (`outgoingIgnoreTls`,
`ignoreTLS` on the relay config) to skip STARTTLS on plaintext relays (#377).
This can expose messages and credentials. It has no effect with `--outgoing-secure`.
