/**
 * Send Engine — Channel Abstraction Layer
 *
 * Common interface, isolated implementations.
 * The State Controller's core logic doesn't know which channel
 * it's using — only the channel modules know.
 *
 * Currently implements:
 * - WhatsApp via Meta Cloud API (template-based for cold outreach)
 * - Email via SMTP (Nodemailer-compatible)
 *
 * Both use placeholder mode when credentials are not configured,
 * returning an explicit failure instead of marking an unsent message as delivered.
 */

import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:SEND');

// ═══════════════════════════════════════
// WHATSAPP CHANNEL
// ═══════════════════════════════════════

/**
 * Send a WhatsApp message via Meta Cloud API.
 * Falls back to placeholder mode if credentials are not configured.
 *
 * @param {string} phoneNumber - E.164 format
 * @param {string} messageText - The message body
 * @param {Object} options - { templateName, templateParams }
 * @returns {Object} { success, externalId, mode }
 */
async function sendWhatsApp(phoneNumber, messageText, options = {}) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    log.info(`[PLACEHOLDER] WhatsApp → ${phoneNumber}`);
    log.info(`[PLACEHOLDER] Content: ${messageText.substring(0, 100)}...`);
    return {
      success: false,
      error: 'WhatsApp credentials are not configured',
      externalId: null,
      mode: 'PLACEHOLDER',
    };
  }

  try {
    const { default: axios } = await import('axios');
    const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;

    // For cold outreach (no existing conversation), use template
    const payload = options.templateName
      ? {
          messaging_product: 'whatsapp',
          to: phoneNumber,
          type: 'template',
          template: {
            name: options.templateName,
            language: { code: 'en' },
            components: options.templateParams || [],
          },
        }
      : {
          messaging_product: 'whatsapp',
          to: phoneNumber,
          type: 'text',
          text: { body: messageText },
        };

    const response = await axios.post(url, payload, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 15000,
    });

    const messageId = response.data?.messages?.[0]?.id;
    log.info(`WhatsApp sent → ${phoneNumber}`, { messageId });

    return {
      success: true,
      externalId: messageId,
      mode: 'LIVE',
    };
  } catch (err) {
    const errorData = err.response?.data?.error;
    log.error(`WhatsApp send failed → ${phoneNumber}`, errorData?.message || err.message);

    return {
      success: false,
      error: errorData?.message || err.message,
      errorCode: errorData?.code,
      mode: 'LIVE',
    };
  }
}

// ═══════════════════════════════════════
// EMAIL CHANNEL
// ═══════════════════════════════════════

/**
 * Send an email via SMTP.
 * Falls back to placeholder mode if credentials are not configured.
 *
 * @param {string} toEmail - Recipient email
 * @param {string} subject - Email subject line
 * @param {string} body - Email body (plain text)
 * @param {Object} options - { fromName, fromEmail }
 * @returns {Object} { success, externalId, mode }
 */
async function sendEmail(toEmail, subject, body, options = {}) {
  const smtpHost = process.env.SMTP_HOST;
  const smtpUser = process.env.SMTP_USER;

  if (!smtpHost || !smtpUser) {
    log.info(`[PLACEHOLDER] Email → ${toEmail}`);
    log.info(`[PLACEHOLDER] Subject: ${subject}`);
    log.info(`[PLACEHOLDER] Body: ${body.substring(0, 100)}...`);
    return {
      success: false,
      error: 'SMTP credentials are not configured',
      externalId: null,
      mode: 'PLACEHOLDER',
    };
  }

  try {
    // Dynamic import to avoid requiring nodemailer when not configured
    const nodemailer = await import('nodemailer');
    const transporter = nodemailer.default.createTransport({
      host: smtpHost,
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: smtpUser,
        pass: process.env.SMTP_PASS,
      },
    });

    const fromName = options.fromName || process.env.EMAIL_FROM_NAME || 'MessMaster';
    const fromEmail = options.fromEmail || process.env.EMAIL_FROM_ADDRESS || smtpUser;

    const info = await transporter.sendMail({
      from: `${fromName} <${fromEmail}>`,
      to: toEmail,
      subject,
      text: body,
      headers: {
        'List-Unsubscribe': `<mailto:${fromEmail}?subject=unsubscribe>`,
      },
    });

    log.info(`Email sent → ${toEmail}`, { messageId: info.messageId });

    return {
      success: true,
      externalId: info.messageId,
      mode: 'LIVE',
    };
  } catch (err) {
    log.error(`Email send failed → ${toEmail}`, err.message);
    return {
      success: false,
      error: err.message,
      mode: 'LIVE',
    };
  }
}

// ═══════════════════════════════════════
// UNIFIED INTERFACE
// ═══════════════════════════════════════

/**
 * Send a message through the appropriate channel.
 *
 * @param {Object} message - { channel, message_content, subject_line }
 * @param {Object} lead - { phone_normalized, email }
 * @returns {Object} Send result
 */
export async function send(message, lead) {
  const channel = message.channel;

  if (channel === 'WHATSAPP') {
    const phone = lead.phone_normalized;
    if (!phone) {
      return { success: false, error: 'No phone number available' };
    }
    return sendWhatsApp(phone, message.message_content);
  }

  if (channel === 'EMAIL') {
    const email = lead.email;
    if (!email) {
      return { success: false, error: 'No email address available' };
    }
    return sendEmail(email, message.subject_line || 'Quick question', message.message_content);
  }

  return { success: false, error: `Unsupported channel: ${channel}` };
}

/**
 * Check which channels are configured (live vs placeholder).
 */
export function getChannelStatus() {
  return {
    WHATSAPP: {
      mode: process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID ? 'LIVE' : 'PLACEHOLDER',
      configured: !!(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
    },
    EMAIL: {
      mode: process.env.SMTP_HOST && process.env.SMTP_USER ? 'LIVE' : 'PLACEHOLDER',
      configured: !!(process.env.SMTP_HOST && process.env.SMTP_USER),
    },
  };
}

/**
 * Generate a 100% Free WhatsApp Direct Click-to-Chat Link (wa.me)
 * Opens WhatsApp Web or WhatsApp Desktop/Mobile directly with pre-filled pitch.
 * Creates a manual contact link; it does not send or verify delivery.
 */
export function createWhatsAppDirectLink(phoneNumber, messageText) {
  if (!phoneNumber) return null;
  const digits = String(phoneNumber).replace(/\D/g, '');
  const cleanPhone = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`;
}

/**
 * Generate a 100% Free Mailto link for direct sending via system email client.
 */
export function createMailtoLink(email, subject, messageText) {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject || 'Important Partnership')}&body=${encodeURIComponent(messageText)}`;
}

export default {
  send,
  getChannelStatus,
  createWhatsAppDirectLink,
  createMailtoLink
};
