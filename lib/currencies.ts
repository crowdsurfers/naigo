// Local currencies a goal can be planned in. Each must also appear in CoinGecko's
// /simple/supported_vs_currencies (checked server-side, cached a day) before it is offered.

export interface Currency {
  code: string; // CoinGecko vs_currency, lower case
  name: string; // "naira"
  label: string; // "Nigerian naira"
  locale: string;
}

export const DEFAULT_CURRENCY = "ngn";

export const CANDIDATES: Currency[] = [
  { code: "ngn", name: "naira", label: "Nigerian naira", locale: "en-NG" },
  { code: "ars", name: "peso", label: "Argentine peso", locale: "es-AR" },
  { code: "try", name: "lira", label: "Turkish lira", locale: "tr-TR" },
  { code: "egp", name: "pound", label: "Egyptian pound", locale: "en-EG" },
  { code: "pkr", name: "rupee", label: "Pakistani rupee", locale: "en-PK" },
  { code: "inr", name: "rupee", label: "Indian rupee", locale: "en-IN" },
  { code: "php", name: "peso", label: "Philippine peso", locale: "en-PH" },
  { code: "idr", name: "rupiah", label: "Indonesian rupiah", locale: "id-ID" },
  { code: "uah", name: "hryvnia", label: "Ukrainian hryvnia", locale: "uk-UA" },
  { code: "brl", name: "real", label: "Brazilian real", locale: "pt-BR" },
  { code: "kes", name: "shilling", label: "Kenyan shilling", locale: "en-KE" },
  { code: "ghs", name: "cedi", label: "Ghanaian cedi", locale: "en-GH" },
];

/** Candidates that CoinGecko supports, in our order (ngn first). */
export function availableCurrencies(supported: string[]): Currency[] {
  const s = new Set(supported.map((c) => c.toLowerCase()));
  return CANDIDATES.filter((c) => s.has(c.code));
}

/** Normalise a requested currency: known candidate → its code; otherwise null. */
export function parseCurrency(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const c = x.trim().toLowerCase();
  return CANDIDATES.some((k) => k.code === c) ? c : null;
}

export function currencyInfo(code: string): Currency {
  return CANDIDATES.find((c) => c.code === code) ?? CANDIDATES[0];
}

/**
 * Symbol display for a currency: its own narrow symbol (₦, ₺, ₹), except where that symbol is a bare
 * "$" (ARS and other pesos) — then the ISO code, so it can't be mistaken for US dollars or USDC.
 */
function symbolDisplay(c: Currency): "narrowSymbol" | "code" {
  try {
    const sym = new Intl.NumberFormat(c.locale, { style: "currency", currency: c.code.toUpperCase(), currencyDisplay: "narrowSymbol" })
      .formatToParts(1)
      .find((p) => p.type === "currency")?.value;
    return sym === "$" ? "code" : "narrowSymbol";
  } catch {
    return "code";
  }
}

/** "₦1,234,567" / "Rp1.234.567" / "ARS 1.627,90" etc. Whole units unless dp is given. */
export function fmtMoney(code: string, n: number, dp = 0): string {
  const c = currencyInfo(code);
  try {
    return new Intl.NumberFormat(c.locale, {
      style: "currency",
      currency: c.code.toUpperCase(),
      currencyDisplay: symbolDisplay(c),
      minimumFractionDigits: dp,
      maximumFractionDigits: dp,
    }).format(n);
  } catch {
    return `${c.code.toUpperCase()} ${n.toLocaleString("en-US", { maximumFractionDigits: dp })}`;
  }
}

/** Compact form for tables: "₦136.8M". */
export function fmtMoneyShort(code: string, n: number): string {
  const c = currencyInfo(code);
  try {
    return new Intl.NumberFormat(c.locale, {
      style: "currency",
      currency: c.code.toUpperCase(),
      currencyDisplay: symbolDisplay(c),
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  } catch {
    return fmtMoney(code, n);
  }
}
