import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { badRequest } from './errors.js';

/** Normalizes a phone number to E.164 (e.g. +14155552671) or throws a 400. */
export function normalizePhone(input: string, defaultCountry?: string): string {
  const country = defaultCountry && /^[A-Z]{2}$/.test(defaultCountry) ? (defaultCountry as CountryCode) : undefined;
  const parsed = parsePhoneNumberFromString(input.trim(), country);
  if (!parsed || !parsed.isValid()) {
    throw badRequest('invalid_phone', 'Enter a valid phone number including the country code, e.g. +1 415 555 2671');
  }
  return parsed.number;
}

export function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}${'•'.repeat(Math.max(0, phone.length - 5))}${phone.slice(-2)}`;
}
