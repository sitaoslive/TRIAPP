/**
 * C-016 LEX/PII boundary filter. Returns CATEGORIES only — never the matched
 * values — so rejection logs cannot themselves leak the PII. This is a
 * defense-in-depth net, not a proof of absence: the structural boundary is
 * enumerated handoff fields + workspace isolation (see apex-executive-engine).
 */
export type PiiCategory =
  | "email" | "phone" | "government_id" | "court_filing_ref" | "address"
  | "person_name" | "payment_card" | "bank_account";

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

export function detectPii(text: string): PiiCategory[] {
  const found = new Set<PiiCategory>();
  const t = text.normalize("NFKC");
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(t)) found.add("email");
  // Colombian mobile / international phone with separators.
  if (/(\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/.test(t) ||
      /\+\d{1,3}[\s-]\d{3}[\s-]\d{3,4}[\s-]\d{4}\b/.test(t)) found.add("phone");
  // Government IDs: keyword+number, or bare long digit runs (cédula/NIT style).
  if (/\b(c[eé]dula|nit|pasaporte|passport|documento de identidad|cc|ti)\b[^0-9]{0,20}\d[\d.\s-]{4,}\d/i.test(t)) {
    found.add("government_id");
  }
  if (/\b\d{1,3}(?:\.\d{3}){2,3}(?:-\d)?\b/.test(t)) found.add("government_id"); // 1.234.567.890
  // Court filing references: 23-digit radicado or keyword+number.
  if (/\b\d{23}\b/.test(t) ||
      /\b(radicado|expediente|proceso|demanda|tutela)\b[^0-9]{0,25}\d[\d\s-]{5,}\d/i.test(t)) {
    found.add("court_filing_ref");
  }
  // Street addresses (CO style).
  if (/\b(calle|carrera|cra|avenida|av|diagonal|transversal|cl)\.?\s+\d+\s*(#|n[°o]\.?|sur|norte|este|oeste)?\s*\d*/i.test(t) &&
      /#|n[°o]\./i.test(t)) found.add("address");
  // Labeled person fields or honorific + capitalized name pair.
  if (/\b(nombre|cliente|demandante|demandado|accionante|apoderado|representante|paciente|titular)\s*[:\-]\s*\S+/i.test(t) ||
      /\b(señor|señora|senor|senora|don|doña|dona|dr\.?|dra\.?)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)+/.test(t)) {
    found.add("person_name");
  }
  for (const m of t.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/[ -]/g, "");
    if (luhnOk(digits)) { found.add("payment_card"); break; }
  }
  if (/\b(cuenta|account|iban|clabe)\b[^0-9]{0,20}\d[\d\s-]{7,}\d/i.test(t)) found.add("bank_account");
  return [...found];
}

export function containsPii(text: string): boolean {
  return detectPii(text).length > 0;
}
