---
'maildev': patch
---

Read `MAILDEV_INCOMING_CERT` and `MAILDEV_INCOMING_KEY` so incoming SMTP can start with `MAILDEV_INCOMING_SECURE=true` when configured through environment variables (#492).
