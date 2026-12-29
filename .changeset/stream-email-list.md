---
'@maildev/api': patch
---

Stream the JSON array returned by `GET /api/email` to reduce peak memory use when downloading large mailboxes (#517). The response still includes all matching messages unless you request a page.
