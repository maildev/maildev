---
'@maildev/smtp': patch
'maildev': patch
---

`MAILDEV_INCOMING_PASS` / `--incoming-pass` now also accepts a bcrypt hash, so the password does not have to be stored in plain text. Clients still send the password itself. If your current plain-text password is itself a complete bcrypt hash, it is now treated as a hash, so clients can no longer log in by sending that string (#427).
