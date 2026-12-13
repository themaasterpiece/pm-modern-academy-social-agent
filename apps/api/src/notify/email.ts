import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";

let transporter: Transporter | null = null;

export function emailConfigured(): boolean {
  return !!(env.SMTP_HOST && env.SMTP_FROM);
}

/** Test hook: capture outgoing mail. */
export const sentMail: { to: string; subject: string; text: string }[] = [];

export async function sendEmail(to: string, subject: string, text: string, html?: string): Promise<void> {
  if (env.NODE_ENV === "test") {
    sentMail.push({ to, subject, text });
    return;
  }
  if (!emailConfigured()) throw new Error("SMTP is not configured");
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  await transporter.sendMail({ from: env.SMTP_FROM, to, subject, text, html });
}
