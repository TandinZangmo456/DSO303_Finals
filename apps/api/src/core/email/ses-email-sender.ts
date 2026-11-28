import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { EmailMessage, EmailSender } from "./email-sender.js";

/**
 * Amazon SES (API v2) adapter for account emails (verification, password
 * reset). Uses the instance role's credentials, so there is no SMTP password
 * to store. In the SES sandbox, mail is only delivered to verified addresses.
 */
export class SesEmailSender implements EmailSender {
  private readonly client: SESv2Client;

  constructor(
    private readonly from: string,
    region?: string,
  ) {
    this.client = new SESv2Client({ region });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [message.to] },
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: message.text, Charset: "UTF-8" },
              ...(message.html ? { Html: { Data: message.html, Charset: "UTF-8" } } : {}),
            },
          },
        },
      }),
    );
  }
}
