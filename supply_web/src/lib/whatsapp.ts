/** A phone as wa.me wants it (digits with the country code); a local Egyptian number gets 20. "" = not a phone number. */
export function waNumber(phone: string): string {
  const digits = phone.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const first = digits.split(/[,/;|]/)[0].replace(/(?!^\s*\+)[^\d]/g, "").trim();
  let n = first.replace(/^\+/, "").replace(/^00/, "");
  if (/^0\d{8,10}$/.test(n) && !/^(\+|00)/.test(first)) n = `20${n.slice(1)}`;
  else if (/^1[0125]\d{8}$/.test(n)) n = `20${n}`;
  return /^\d{10,15}$/.test(n) ? n : "";
}
export const waLink = (phone: string, text: string) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
