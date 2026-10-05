import { Resend } from "resend";
import type { AppConfig } from "../config.js";

export class EmailService {
  private readonly resend: Resend | null;
  constructor(private readonly config: AppConfig) {
    this.resend = config.RESEND_API_KEY ? new Resend(config.RESEND_API_KEY) : null;
  }

  async sendFamilyInvitation(email: string, input: { code: string; inviterName: string; familyName: string }) {
    const url = `${this.config.APP_ORIGIN}/invite?code=${encodeURIComponent(input.code)}`;
    if (!this.resend) return { delivered: false, previewUrl: url };
    const { error } = await this.resend.emails.send({
      from: this.config.RESEND_FROM_EMAIL,
      to: email,
      subject: `${input.inviterName} invited you to Kinship`,
      html: `<p>${input.inviterName} invited you to join ${input.familyName} on Kinship.</p><p><a href="${url}">View invitation</a></p><p>You can also enter this invite code: <strong>${input.code}</strong></p>`,
    });
    if (error) throw new Error(`Resend failed: ${error.message}`);
    return { delivered: true };
  }
}
