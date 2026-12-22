import fs from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";
import { getEnv } from "../env.js";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SendResult {
  status: "sent" | "skipped";
  providerMessageId?: string;
  error?: string;
}

/**
 * Email sender with an honest development fallback:
 *  - SMTP_HOST set  -> real SMTP via nodemailer.
 *  - SMTP_HOST empty -> the message is appended to OUTBOX_DIR/emails.jsonl
 *    and the result status is "skipped" (dev outbox). This is how local
 *    verification / password-reset links are delivered during development
 *    and in tests. Never deploy relying on the outbox fallback.
 */
export async function sendEmail(mail: OutgoingEmail): Promise<SendResult> {
  const env = getEnv();
  if (env.SMTP_HOST) {
    try {
      const transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
      });
      const info = await transporter.sendMail({
        from: env.SMTP_FROM,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
      return { status: "sent", providerMessageId: info.messageId };
    } catch (err) {
      return { status: "skipped", error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Dev outbox fallback
  try {
    const outboxDir = path.resolve(process.cwd(), env.OUTBOX_DIR);
    await fs.mkdir(outboxDir, { recursive: true });
    const record = { at: new Date().toISOString(), ...mail };
    await fs.appendFile(path.join(outboxDir, "emails.jsonl"), JSON.stringify(record) + "\n", "utf8");
  } catch (err) {
    console.error("[rebench] failed to write dev outbox email", err);
  }
  console.log(`[rebench:dev-email] to=${mail.to} subject="${mail.subject}"`);
  return { status: "skipped", error: "SMTP not configured; written to dev outbox" };
}
