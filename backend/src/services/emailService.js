const nodemailer = require('nodemailer');
const { env, isEmailConfigured } = require('../config/env');

let customMailerForTesting = null;

function setEmailSenderForTesting(fn) {
  customMailerForTesting = fn;
}

/**
 * Send transactional email via Resend HTTPS API or SMTP (Nodemailer).
 * Never logs OTP codes or private credentials.
 */
async function sendEmail({ to, subject, text, html }) {
  if (customMailerForTesting) {
    return customMailerForTesting({ to, subject, text, html });
  }

  if (env.email.resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.email.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.email.from,
        to: [to],
        subject,
        text,
        html,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || `Email provider error (${res.status})`);
    }
    return { provider: 'resend', messageId: data?.id || '' };
  }

  if (env.email.smtpHost && env.email.smtpUser && env.email.smtpPass) {
    const transporter = nodemailer.createTransport({
      host: env.email.smtpHost,
      port: env.email.smtpPort,
      secure: env.email.smtpSecure || env.email.smtpPort === 465,
      auth: {
        user: env.email.smtpUser,
        pass: env.email.smtpPass,
      },
    });

    const info = await transporter.sendMail({
      from: env.email.from,
      to,
      subject,
      text,
      html,
    });
    return { provider: 'smtp', messageId: info?.messageId || '' };
  }

  throw new Error('Email provider is not configured');
}

async function sendPasswordResetOtpEmail({ to, name, otp, gymName = 'Fitness Freak', expiresMinutes = 10 }) {
  const safeName = String(name || 'Member').replace(/[<>]/g, '');
  const safeGym = String(gymName).replace(/[<>]/g, '');
  const subject = `${safeGym} — Password Reset Verification Code`;
  const text = [
    `Hello ${safeName},`,
    '',
    `Your one-time password reset verification code is: ${otp}`,
    `This code expires in ${expiresMinutes} minutes and allows limited verification attempts.`,
    '',
    `If you did not request a password reset, you can safely ignore this email.`,
    '',
    `${safeGym}`,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #090B0E; color: #F8FAFC; padding: 24px; border-radius: 12px; border: 1px solid #27303D;">
      <h2 style="margin: 0 0 8px; color: #22C55E;">${safeGym}</h2>
      <p style="margin: 0 0 16px; color: #94A3B8; font-size: 14px;">Password Reset Verification</p>
      <p style="font-size: 14px; line-height: 1.5;">Hello ${safeName},</p>
      <p style="font-size: 14px; line-height: 1.5;">Use the verification code below to reset your account password:</p>
      <div style="margin: 20px 0; padding: 16px; background: #12161C; border: 1px solid #22C55E; border-radius: 10px; text-align: center; font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #00E676;">
        ${otp}
      </div>
      <p style="font-size: 13px; color: #94A3B8;">This code expires in ${expiresMinutes} minutes. Never share this code with anyone.</p>
    </div>
  `;

  return sendEmail({ to, subject, text, html });
}

module.exports = {
  isEmailConfigured,
  sendEmail,
  sendPasswordResetOtpEmail,
  setEmailSenderForTesting,
};
