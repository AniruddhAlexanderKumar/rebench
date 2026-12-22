import { getDb } from "../db/client.js";
import { notifications } from "../db/schema.js";
import { sendEmail } from "./mailer.js";

export type NotificationType =
  | "email_verification"
  | "password_reset"
  | "employee_invite"
  | "repair_received"
  | "quotation_ready"
  | "quotation_approved"
  | "awaiting_components"
  | "repair_completed"
  | "ready_for_collection"
  | "payment_confirmation";

/**
 * Record a notification and attempt delivery.
 * Email is implemented; SMS/WhatsApp channels are created as `skipped`
 * records with an explicit reason until providers are configured
 * (see docs/KNOWN_LIMITATIONS.md). Failures never throw into the caller.
 */
export async function notifyCustomer(params: {
  organisationId: string;
  ticketId?: string | null;
  channel?: "email" | "sms" | "whatsapp";
  type: NotificationType;
  recipient: string | null | undefined;
  subject: string;
  body: string;
}): Promise<void> {
  const channel = params.channel ?? "email";
  const recipient = params.recipient?.trim();

  if (!recipient) {
    await insertNotification(params, channel, "", "skipped", "No recipient address on file");
    return;
  }
  if (channel !== "email") {
    await insertNotification(
      params,
      channel,
      recipient,
      "skipped",
      `${channel} provider is not configured (module disabled)`,
    );
    return;
  }

  const result = await sendEmail({ to: recipient, subject: params.subject, text: params.body });
  await insertNotification(
    params,
    channel,
    recipient,
    result.status,
    result.error ?? null,
    result.providerMessageId ?? null,
  );
}

async function insertNotification(
  params: Parameters<typeof notifyCustomer>[0],
  channel: "email" | "sms" | "whatsapp",
  recipient: string,
  status: "queued" | "sent" | "failed" | "skipped",
  error: string | null,
  providerMessageId: string | null = null,
): Promise<void> {
  try {
    await getDb().insert(notifications).values({
      organisationId: params.organisationId,
      ticketId: params.ticketId ?? null,
      channel,
      type: params.type,
      recipient,
      subject: params.subject,
      body: params.body,
      status,
      error,
      providerMessageId,
      sentAt: status === "sent" ? new Date() : null,
    });
  } catch (err) {
    console.error("[rebench] failed to record notification", params.type, err);
  }
}
