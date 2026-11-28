/**
 * The one place that knows how the backend writes money: decimal strings ("680.00"),
 * never JSON numbers. Inside the frontend every amount is integer cents (lib/money.ts).
 * Conversion works on digits, never on floats.
 */

import { cents, type Cents } from "../money";

/** "680.00", "85" or "6.8" as cents. Anything else is a broken response, not a zero. */
export function moneyFromWire(value: string): Cents {
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) throw new TypeError(`Unreadable amount from the API: ${JSON.stringify(value)}`);
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents(negative ? -amount : amount);
}

/** Cents as the decimal string the backend accepts: 68000 is "680.00". */
export function moneyToWire(amount: Cents): string {
  const sign = amount < 0 ? "-" : "";
  const digits = String(Math.abs(amount)).padStart(3, "0");
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
