import { createTransport, type Transporter } from 'nodemailer';

/**
 * Transactional email.
 *
 * Local development points at Mailpit (http://localhost:8025), so verification
 * and reset links are readable without a real provider. When no SMTP host is
 * configured the driver logs the message instead of failing — a missing mail
 * server must not block sign-up during development, but it must be obvious in
 * the logs that nothing was actually sent.
 */

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
const FROM = process.env.EMAIL_FROM ?? 'Playground <no-reply@playground.local>';

let transporter: Transporter | null = null;
let transporterChecked = false;

function getTransporter(): Transporter | null {
  if (transporterChecked) return transporter;
  transporterChecked = true;

  const host = process.env.SMTP_HOST;
  if (!host || process.env.EMAIL_DRIVER === 'log') return null;

  transporter = createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 1025),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? '' }
      : undefined,
    // Mailpit and similar dev servers present a self-signed certificate.
    tls: { rejectUnauthorized: process.env.NODE_ENV === 'production' },
  });

  return transporter;
}

interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

async function send(mail: Mail): Promise<boolean> {
  const transport = getTransporter();

  if (!transport) {
    // eslint-disable-next-line no-console
    console.info(`[email] (not sent — no SMTP configured)\n  to: ${mail.to}\n  subject: ${mail.subject}\n  ${mail.text.replace(/\n/g, '\n  ')}`);
    return false;
  }

  try {
    await transport.sendMail({ from: FROM, ...mail });
    return true;
  } catch (error) {
    // Never surface a mail failure to the caller as an error: it would leak
    // whether an address exists, and the user-facing flow is identical either
    // way ("check your email").
    // eslint-disable-next-line no-console
    console.error('[email] send failed', error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

function layout(heading: string, body: string, action?: { label: string; href: string }): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:32px 16px;background:#f7f1e3;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:#2b2724;">
    <div style="max-width:520px;margin:0 auto;background:#fffdf7;border:1px solid #e3d9c4;border-radius:14px;padding:32px;">
      <div style="font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#9a9086;margin-bottom:20px;">Playground</div>
      <h1 style="margin:0 0 16px;font-size:22px;font-weight:600;line-height:1.3;">${heading}</h1>
      <div style="font-size:15px;line-height:1.6;color:#6b6259;">${body}</div>
      ${
        action
          ? `<div style="margin-top:28px;"><a href="${action.href}" style="display:inline-block;background:#c9713f;color:#fff;text-decoration:none;font-size:14px;font-weight:500;padding:11px 20px;border-radius:9px;">${action.label}</a></div>
      <p style="margin-top:20px;font-size:12px;color:#9a9086;line-height:1.5;">If the button does not work, copy this link into your browser:<br /><span style="word-break:break-all;color:#6b6259;">${action.href}</span></p>`
          : ''
      }
    </div>
    <p style="max-width:520px;margin:16px auto 0;font-size:12px;color:#9a9086;text-align:center;">
      You are receiving this because an account action was requested on Playground.
    </p>
  </body>
</html>`;
}

export async function sendVerificationEmail(to: string, token: string, name: string): Promise<boolean> {
  const href = `${APP_URL}/verify-email?token=${encodeURIComponent(token)}`;

  return send({
    to,
    subject: 'Confirm your email address',
    html: layout(
      `Welcome, ${escapeHtml(name)}`,
      'Confirm your email address to finish setting up your Playground account. This link expires in 24 hours.',
      { label: 'Confirm email address', href },
    ),
    text: `Welcome, ${name}.\n\nConfirm your email address to finish setting up your Playground account:\n${href}\n\nThis link expires in 24 hours.`,
  });
}

export async function sendPasswordResetEmail(to: string, token: string, name: string): Promise<boolean> {
  const href = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;

  return send({
    to,
    subject: 'Reset your password',
    html: layout(
      'Reset your password',
      `Hello ${escapeHtml(name)}, we received a request to reset your Playground password. This link expires in 1 hour. If you did not ask for this, you can ignore this email — your password will not change.`,
      { label: 'Choose a new password', href },
    ),
    text: `Hello ${name},\n\nWe received a request to reset your Playground password:\n${href}\n\nThis link expires in 1 hour. If you did not ask for this, ignore this email.`,
  });
}

export async function sendInvitationEmail(options: {
  to: string;
  token: string;
  inviterName: string;
  playgroundName: string;
  workspaceName: string;
  message?: string | null;
  role: string;
}): Promise<boolean> {
  const href = `${APP_URL}/invite/${encodeURIComponent(options.token)}`;

  const note = options.message
    ? `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #e3d9c4;background:#f7f1e3;border-radius:0 8px 8px 0;color:#2b2724;font-style:italic;">${escapeHtml(options.message)}</blockquote>`
    : '';

  return send({
    to: options.to,
    subject: `${options.inviterName} invited you to ${options.playgroundName}`,
    html: layout(
      `You have been invited to ${escapeHtml(options.playgroundName)}`,
      `<strong>${escapeHtml(options.inviterName)}</strong> invited you to join <strong>${escapeHtml(options.playgroundName)}</strong> in ${escapeHtml(options.workspaceName)} as a ${escapeHtml(options.role.toLowerCase())}.${note}`,
      { label: 'Open the playground', href },
    ),
    text: `${options.inviterName} invited you to join "${options.playgroundName}" in ${options.workspaceName} as a ${options.role.toLowerCase()}.\n\n${options.message ? `"${options.message}"\n\n` : ''}Accept the invitation:\n${href}`,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
