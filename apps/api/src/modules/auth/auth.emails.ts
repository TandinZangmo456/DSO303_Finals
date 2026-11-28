import type { EmailMessage } from "../../core/email/email-sender.js";

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, name: string, body: string, buttonText: string, link: string): string {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1f2937">
<h2 style="margin-top:0">${escape(title)}</h2>
<p>Hi ${escape(name)},</p>
<p>${body}</p>
<p><a href="${escape(link)}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escape(buttonText)}</a></p>
<p style="font-size:13px;color:#6b7280">Or paste this link into your browser:<br>${escape(link)}</p>
<p style="font-size:13px;color:#6b7280">If you didn't request this, you can ignore this email.</p>
</body></html>`;
}

export function verificationEmail(to: string, name: string, link: string, hours: number): EmailMessage {
  return {
    to,
    subject: "Verify your BorrowBox account",
    text: `Hi ${name},\n\nConfirm your college email to start using BorrowBox:\n${link}\n\nThis link expires in ${hours} hours.`,
    html: layout(
      "Welcome to BorrowBox",
      name,
      `Confirm your college email to start lending and borrowing. This link expires in ${hours} hours.`,
      "Verify email",
      link,
    ),
  };
}

export function passwordResetEmail(to: string, name: string, link: string, minutes: number): EmailMessage {
  return {
    to,
    subject: "Reset your BorrowBox password",
    text: `Hi ${name},\n\nReset your password here:\n${link}\n\nThis link expires in ${minutes} minutes.`,
    html: layout(
      "Reset your password",
      name,
      `Someone (hopefully you) asked to reset your password. This link expires in ${minutes} minutes.`,
      "Choose a new password",
      link,
    ),
  };
}
