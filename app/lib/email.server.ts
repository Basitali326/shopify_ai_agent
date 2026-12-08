import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env.server";

let transport: Transporter | null = null;

export async function sendEmail(to: string, subject: string, text: string) {
  if (!env.smtpHost) {
    console.warn(`[email] SMTP not configured; would send to ${to}: ${subject}`);
    return false;
  }
  transport ??= nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
  });
  await transport.sendMail({ from: env.mailFrom, to, subject, text });
  return true;
}
