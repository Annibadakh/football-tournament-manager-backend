const nodemailer = require("nodemailer");
const config = require("../config/env");
const logger = require("../config/logger");
const { addJob, registerHandler } = require("../jobs/queue");
const { QUEUE, JOB, EMAIL_PRIORITY } = require("../constants/job.constants");
const { EXTERNAL_TIMEOUT_MS } = require("../constants/common.constants");

// Without SMTP settings (local dev, tests) emails are written to the log instead of sent
const transporter = config.mail.isConfigured
  ? nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      auth: { user: config.mail.user, pass: config.mail.pass },
      // A failed send is retried by the queue, so give up quickly instead of hanging a worker
      connectionTimeout: EXTERNAL_TIMEOUT_MS.SMTP_CONNECT,
      greetingTimeout: EXTERNAL_TIMEOUT_MS.SMTP_CONNECT,
      socketTimeout: EXTERNAL_TIMEOUT_MS.SMTP_SOCKET,
    })
  : null;

// Sends right now; used by the email worker. A thrown error makes the queue retry
const sendEmail = async ({ to, subject, html, text }) => {
  if (!transporter) {
    logger.info({ to, subject, text }, "Email not sent (SMTP not configured)");
    return;
  }
  await transporter.sendMail({ from: config.mail.from, to, subject, html, text });
};

registerHandler(QUEUE.EMAIL, JOB.SEND_EMAIL, sendEmail);

/**
 * Puts an email on the queue so the request never waits for the mail server,
 * and a failed send is retried. Security emails (OTP, password reset) jump the queue.
 */
const queueEmail = async (message, { isSecurity = false } = {}) => {
  if (!message?.to) return;
  await addJob(QUEUE.EMAIL, JOB.SEND_EMAIL, message, {
    priority: isSecurity ? EMAIL_PRIORITY.SECURITY : EMAIL_PRIORITY.NORMAL,
  });
};

module.exports = { sendEmail, queueEmail };
