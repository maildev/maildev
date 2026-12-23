/* global describe, it */
'use strict'

/**
 * MailDev - api.js -- test the Node.js API
 */

const assert = require('assert')
const { once } = require('events')
const { promisify } = require('util')
const nodemailer = require('nodemailer')
const MailDev = require('../index.js')
const delay = require('../lib/utils').delay

// email opts for nodemailer
const emailOpts = {
  from: '\'Fred Foo 👻\' <foo@example.com>', // sender address
  to: 'bar@example.com, baz@example.com', // list of receivers
  subject: 'Hello ✔', // Subject line
  text: 'Hello world?', // plain text body
  html: '<b>Hello world?</b>' // html body
}

const port = 9025
const createTransporter = async () => {
  return nodemailer.createTransport({
    host: '0.0.0.0',
    port,
    auth: { type: 'login', user: 'username', pass: 'password' }
  })
}

function waitMailDevShutdown (maildev) {
  return new Promise((resolve) => {
    maildev.close(() => resolve())
  })
}

describe('MailDev', () => {
  describe('constructor', () => {
    it('should accept arguments', (done) => {
      const maildev = new MailDev({
        smtp: port,
        web: 9000,
        outgoingHost: 'smtp.gmail.com',
        silent: true,
        disableWeb: true
      })

      assert.strictEqual(maildev.port, port)
      assert.strictEqual(maildev.getOutgoingHost(), 'smtp.gmail.com')

      maildev.close(done)
    })

    it('should return mailserver object', function (done) {
      const maildev = new MailDev({
        silent: true,
        disableWeb: true
      })

      assert.strictEqual(typeof maildev.getEmail, 'function')
      assert.strictEqual(typeof maildev.relayMail, 'function')

      maildev.close(done)
    })
  })

  describe('listen/close', () => {
    const maildev = new MailDev({
      silent: true,
      disableWeb: true
    })

    it('should start the mailserver', (done) => {
      maildev.listen(done)
    })

    it('should stop the mailserver', (done) => {
      maildev.close(done)
    })
  })

  describe('Email', () => {
    it('should receive emails', async () => {
      const maildev = new MailDev({
        silent: true,
        disableWeb: true,
        smtp: port
      })
      await maildev.listen()
      const transporter = await createTransporter()
      const getAllEmail = promisify(maildev.getAllEmail)

      try {
        await transporter.sendMail(emailOpts)

        // The message can be acknowledged before parsing and storage finish.
        for (let attempt = 0; attempt < 10; attempt++) {
          const emails = await getAllEmail()
          if (emails.length > 0) {
            assert.strictEqual(Array.isArray(emails), true)
            assert.strictEqual(emails.length, 1)
            assert.strictEqual(emails[0].text, emailOpts.text)
            return
          }
          await delay(100)
        }

        assert.fail('MailDev did not store the received email')
      } finally {
        transporter.close()
        await waitMailDevShutdown(maildev)
      }
    })

    it('should emit events when receiving emails', async () => {
      const maildev = new MailDev({
        silent: true,
        disableWeb: true,
        smtp: port
      })
      const transporter = await createTransporter()
      await maildev.listen()

      try {
        const [[email]] = await Promise.all([
          once(maildev, 'new'),
          transporter.sendMail(emailOpts)
        ])
        assert.strictEqual(email.text, emailOpts.text)
      } finally {
        transporter.close()
        await waitMailDevShutdown(maildev)
      }
    })
  })
})
