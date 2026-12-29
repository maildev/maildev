---
'@maildev/mcp': patch
---

Send the requests of the standalone `maildev-mcp` to `/api`, so it works with the documented `MAILDEV_API_URL`, and let `maildev_delete_email` delete an email instead of failing with a 400 (#624).
