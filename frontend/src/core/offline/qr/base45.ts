// Base45 (RFC 9285): bytes → texto que el QR guarda en modo alfanumérico, más denso que el binario.
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

export function base45Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      let n = bytes[i]! * 256 + bytes[i + 1]!;
      const c = n % 45;
      n = (n - c) / 45;
      const d = n % 45;
      const e = (n - d) / 45;
      out += ALPHABET[c]! + ALPHABET[d]! + ALPHABET[e]!;
    } else {
      const n = bytes[i]!;
      out += ALPHABET[n % 45]! + ALPHABET[Math.floor(n / 45)]!;
    }
  }
  return out;
}

export function base45Decode(text: string): Uint8Array {
  const out: number[] = [];
  const value = (ch: string) => {
    const v = INDEX.get(ch);
    if (v === undefined) throw new Error('Carácter inválido en base45');
    return v;
  };
  for (let i = 0; i < text.length; i += 3) {
    const chunk = text.slice(i, i + 3);
    if (chunk.length === 1) throw new Error('Largo inválido en base45');
    const n = chunk.split('').reduce((acc, ch, j) => acc + value(ch) * 45 ** j, 0);
    if (chunk.length === 3) {
      if (n > 0xffff) throw new Error('Valor inválido en base45');
      out.push(n >> 8, n & 0xff);
    } else {
      if (n > 0xff) throw new Error('Valor inválido en base45');
      out.push(n);
    }
  }
  return new Uint8Array(out);
}
