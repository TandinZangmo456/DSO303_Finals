import nodemailer, { type Transporter } from "nodemailer";
import type { Logger } from "pino";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Port: the rest of the app only knows this interface. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** Real SMTP. Locally points at Mailpit (http://localhost:8025 to see mail). */
export class SmtpEmailSender implements EmailSender {
  private readonly transporter: Transporter;

  constructor(
    private readonly from: string,
    opts: { host: string; port: number; secure: boolean; user?: string; password?: string },
  ) {
    this.transporter = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.secure,
      auth: opts.user ? { user: opts.user, pass: opts.password } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({ from: this.from, ...message });
  }
}

/** Development fallback: writes the email (including links) to the log. */
export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly logger: Logger) {}

  async send(message: EmailMessage): Promise<void> {
    this.logger.info({ email: { to: message.to, subject: message.subject, text: message.text } }, "Email (console driver)");
  }
}

/** Test double: keeps emails in memory so tests can read the links. */
export class InMemoryEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }

  lastTo(to: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to);
  }

  clear(): void {
    this.sent.length = 0;
  }
}
