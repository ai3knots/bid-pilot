/** "$250", "€1,200.50", "₹12,500": a price in the currency it is written in. Falls back to "250 XYZ" for a code the browser does not know. */
export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** "$250 – $750" */
export const moneyRange = (min: number, max: number, currency: string): string => `${money(min, currency)} – ${money(max, currency)}`;
