export type EmailNotificationInput = {
  to: string;
  subject: string;
  template: string;
  variables: Record<string, unknown>;
};

export interface EmailNotificationProvider {
  send(input: EmailNotificationInput): Promise<void>;
}

export class ConsoleEmailNotificationProvider implements EmailNotificationProvider {
  async send(input: EmailNotificationInput): Promise<void> {
    console.log("[email-stub]", JSON.stringify(input));
  }
}
