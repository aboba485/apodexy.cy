/**
 * Money. Inside the frontend every amount is a whole number of cents: no floats,
 * so €639.20 is 63920 and sums never drift. Amounts are converted once, at the
 * data-layer boundary (lib/api/wire.ts), and formatted once (lib/format.ts).
 */

declare const centsBrand: unique symbol;

/** An amount in euro cents. A plain number cannot be passed where money is expected. */
export type Cents = number & { readonly [centsBrand]: "cents" };

/** Marks a whole number of cents as money. A fraction is a bug: round where it arises (see pct). */
export function cents(value: number): Cents {
  if (!Number.isInteger(value)) throw new RangeError(`Not a whole number of cents: ${value}`);
  return value as Cents;
}

export const ZERO = cents(0);

export function add(...amounts: Cents[]): Cents {
  return amounts.reduce((total, amount) => total + amount, 0) as Cents;
}

export function sub(amount: Cents, less: Cents): Cents {
  return (amount - less) as Cents;
}

export function min(a: Cents, b: Cents): Cents {
  return a <= b ? a : b;
}

/** A share of an amount, rounded to the nearest cent. `rate` is a fraction: 0.95 is 95 %. */
export function pct(amount: Cents, rate: number): Cents {
  return Math.round(amount * rate) as Cents;
}

/** What part of `whole` the `part` is, from 0 to 1, for bar widths. 0 when there is nothing to divide. */
export function share(part: Cents, whole: Cents): number {
  return whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 0;
}

/** Euros as a decimal number, for Intl formatting only. Never do arithmetic on the result. */
export function toEuros(amount: Cents): number {
  return amount / 100;
}
