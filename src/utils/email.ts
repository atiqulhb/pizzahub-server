import nodemailer from "nodemailer";
import { env } from "../config/env.js";

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!env.hasSmtp) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

export async function sendOrderStatusEmail(params: {
  to: string;
  customerName: string;
  itemName: string;
  vendorName: string;
  status: "accepted" | "rejected";
  deliveryDate: string;
  deliveryAddress: string;
}): Promise<void> {
  const mailer = getTransporter();
  if (!mailer) {
    // Graceful no-op when SMTP credentials are not configured
    return;
  }

  const isAccepted = params.status === "accepted";
  const subject = isAccepted
    ? `Your PizzaHub order for ${params.itemName} was accepted!`
    : `Update on your PizzaHub order for ${params.itemName}`;

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; background: #fff8f1; border-radius: 12px; border: 1px solid #f0e2d4;">
      <h2 style="color: #c83226; margin-top: 0;">PizzaHub</h2>
      <p style="color: #1e1612;">Hi ${params.customerName},</p>
      <p style="color: #1e1612;">
        ${params.vendorName} has <strong style="color: ${isAccepted ? "#166534" : "#991b1b"};">${params.status.toUpperCase()}</strong> your order for <strong>${params.itemName}</strong>.
      </p>
      <div style="background: #ffffff; padding: 14px; border-radius: 8px; border: 1px solid #f0e2d4; margin: 16px 0;">
        <p style="margin: 4px 0;"><strong>Delivery Date:</strong> ${params.deliveryDate}</p>
        <p style="margin: 4px 0;"><strong>Delivery Address:</strong> ${params.deliveryAddress}</p>
      </div>
      <p style="color: #6b5b50; font-size: 13px;">Thank you for ordering with PizzaHub — Hot &amp; Fresh Pizza Delivered to Your Door.</p>
    </div>
  `;

  try {
    await mailer.sendMail({
      from: env.SMTP_FROM,
      to: params.to,
      subject,
      html,
    });
  } catch (err) {
    console.warn("⚠️ Email notification failed:", (err as Error).message);
  }
}
