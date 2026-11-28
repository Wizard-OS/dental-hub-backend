export type ClinicalChannel = 'whatsapp' | 'sms' | 'email';
export type MessagingProvider = 'twilio' | 'resend';
export type ConnectionState =
  'unverified' | 'ready' | 'invalid' | 'disconnected';
export type StringFields = Record<string, string>;

export interface ProviderConnection {
  id: string;
  clinicId: string;
  provider: MessagingProvider;
  settings: StringFields;
  encryptedCredentials: string;
  state: ConnectionState;
  verifiedAt: Date | null;
  dispatchEnabled: boolean;
}

export interface ContactPreference {
  clinicId: string;
  patientId: string;
  channel: ClinicalChannel;
  consent: 'opted_in' | 'opted_out' | 'unknown';
  updatedAt: Date;
}

export class MessagingNotFoundError extends Error {}
export class MessagingValidationError extends Error {}

export function connectionFields(
  provider: MessagingProvider,
  input: StringFields,
) {
  const settings: StringFields = {};
  const credentials: StringFields = {};
  const publicKeys =
    provider === 'twilio'
      ? ['accountSid', 'smsFrom', 'whatsappFrom']
      : ['fromEmail', 'receivingDomain'];
  const secretKeys =
    provider === 'twilio' ? ['authToken'] : ['apiKey', 'webhookSecret'];

  for (const [key, value] of Object.entries(input)) {
    if (publicKeys.includes(key)) settings[key] = value.trim();
    else if (secretKeys.includes(key)) {
      if (value.trim()) credentials[key] = value.trim();
    } else throw new MessagingValidationError('Unsupported provider field');
  }

  return { settings, credentials };
}

export function validateConnection(
  provider: MessagingProvider,
  settings: StringFields,
  credentials: StringFields,
) {
  if (provider === 'twilio') {
    if (
      !/^AC[a-f0-9]{32}$/i.test(settings.accountSid ?? '') ||
      !credentials.authToken
    )
      throw new MessagingValidationError(
        'Twilio account SID and auth token are required',
      );

    if (!settings.smsFrom && !settings.whatsappFrom)
      throw new MessagingValidationError('A sender number is required');

    for (const sender of [settings.smsFrom, settings.whatsappFrom].filter(
      Boolean,
    )) {
      if (!/^\+[1-9]\d{7,14}$/.test(sender))
        throw new MessagingValidationError(
          'Sender numbers must use E.164 format',
        );
    }
  } else {
    if (!credentials.apiKey || !credentials.webhookSecret)
      throw new MessagingValidationError(
        'Resend API key and webhook secret are required',
      );

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(settings.fromEmail ?? ''))
      throw new MessagingValidationError('A sender email is required');

    if (
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(
        settings.receivingDomain ?? '',
      )
    )
      throw new MessagingValidationError('A receiving domain is required');
  }
}
