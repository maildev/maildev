---
'maildev': patch
---

Add `--log-format json` / `MAILDEV_LOG_FORMAT=json` (`logFormat`) to write each log
entry as one line of JSON with `timestamp`, `level` and `message`, including the
`--log-mail-contents` output, for log aggregators (#516). `text` stays the default.
