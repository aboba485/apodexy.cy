/**
 * The one place that knows how the backend writes money.
 *
 * Assumed until the contract (AGENTS.md) settles it: integer cents (68000), or a
 * decimal string ("680.00"). If the backend sends something else, change
 * moneyFromWire and moneyToWire here; nothing else in the frontend moves.
 */

import { cents, type Cents } from "../money";

/** Every field of the API that carries money. */
const MONEY_FIELDS = new Set([
  "amount",
  "unit_price",
  "verified_amount",
  "approved_amount",
  "financed_amount",
  "advance_amount",
  "fee_amount",
  "net_amount",
  "reserve_amount",
  "remainder_amount",
  "paid_amount",
  "invoiced_amount",
  "not_confirmed_amount",
  "not_approved_amount",
]);

export function moneyFromWire(value: unknown): Cents {
  if (typeof value === "number" && Number.isInteger(value)) return cents(value);
  if (typeof value === "string" && /^-?\d+(\.\d{1,2})?$/.test(value)) {
    const negative = value.startsWith("-");
    const [whole, fraction = ""] = value.replace("-", "").split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return cents(negative ? -amount : amount);
  }
  throw new TypeError(`Unreadable amount from the API: ${JSON.stringify(value)}`);
}

export function moneyToWire(amount: Cents): number {
  return amount;
}

/** Converts every money field of an API response, at any depth, to Cents. */
export function decodeMoney<T>(json: unknown): T {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      out[key] = MONEY_FIELDS.has(key) && field !== null && typeof field !== "object" ? moneyFromWire(field) : walk(field);
    }
    return out;
  };
  return walk(json) as T;
}
