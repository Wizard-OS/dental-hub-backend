import { ConnectionVerifier } from '../application/connections.port';
import { MessagingProvider, StringFields } from '../domain/messaging';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

export class ProviderConnectionVerifier implements ConnectionVerifier {
  constructor(private readonly http: typeof fetch = fetch) {}

  async verify(
    provider: MessagingProvider,
    settings: StringFields,
    credentials: StringFields,
  ) {
    try {
      if (provider === 'twilio') {
        const response = await this.http(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(settings.accountSid)}.json`,
          {
            headers: {
              Authorization: `Basic ${Buffer.from(`${settings.accountSid}:${credentials.authToken}`).toString('base64')}`,
            },
            signal: AbortSignal.timeout(15000),
          },
        );

        if (!response.ok) return false;

        const body = record(await response.json());

        return body.sid === settings.accountSid && body.status === 'active';
      }

      const response = await this.http('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${credentials.apiKey}` },
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) return false;

      const body = record(await response.json());
      const domains = Array.isArray(body.data) ? body.data.map(record) : [];
      const senderDomain = settings.fromEmail.split('@')[1].toLowerCase();

      return [senderDomain, settings.receivingDomain.toLowerCase()].every(
        (name) =>
          domains.some(
            (domain) => domain.name === name && domain.status === 'verified',
          ),
      );
    } catch {
      return false;
    }
  }
}
