import type { SMTPServer } from '@maildev/smtp'

// Keep the exposition label-free. Mail content, addresses and IDs must never become series.
export function renderMetrics(stored: number, smtp?: ReturnType<SMTPServer['getCounters']>): string {
  const lines = [
    '# HELP maildev_emails_stored Emails currently in storage.',
    '# TYPE maildev_emails_stored gauge',
    `maildev_emails_stored ${stored}`,
    '# HELP maildev_uptime_seconds Uptime of the MailDev process in seconds.',
    '# TYPE maildev_uptime_seconds gauge',
    `maildev_uptime_seconds ${process.uptime()}`,
  ]

  if (smtp) {
    lines.push(
      '# HELP maildev_emails_received_total Emails received by SMTP, excluding restored mail.',
      '# TYPE maildev_emails_received_total counter',
      `maildev_emails_received_total ${smtp.received}`,
      '# HELP maildev_emails_relayed_total Successful manual and automatic email relays.',
      '# TYPE maildev_emails_relayed_total counter',
      `maildev_emails_relayed_total ${smtp.relayed}`,
      '# HELP maildev_relay_failures_total Failed relay deliveries, excluding filtered messages.',
      '# TYPE maildev_relay_failures_total counter',
      `maildev_relay_failures_total ${smtp.relayFailures}`
    )
  }

  return lines.join('\n') + '\n'
}
