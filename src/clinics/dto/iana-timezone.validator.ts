import { registerDecorator, ValidationOptions } from 'class-validator';

function isSupportedIanaTimezone(value: unknown): boolean {
  if (typeof value !== 'string' || !value || /^[+-]/.test(value)) return false;

  try {
    new Intl.DateTimeFormat('en', { timeZone: value });

    return true;
  } catch {
    return false;
  }
}

export function IanaTimezone(options?: ValidationOptions): PropertyDecorator {
  return (target, property) =>
    registerDecorator({
      name: 'ianaTimezone',
      target: target.constructor,
      propertyName: String(property),
      options: {
        message: 'timezone must be a supported IANA time zone',
        ...options,
      },
      validator: { validate: isSupportedIanaTimezone },
    });
}
