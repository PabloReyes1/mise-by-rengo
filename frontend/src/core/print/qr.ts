// Código QR como SVG (negro sobre blanco siempre, también en tema oscuro): para la pantalla y
// para el ticket impreso con el diálogo del sistema (Docs/09 §6.5).
import { encode } from 'uqr';

/** SVG del QR con un solo trazo; `label` va como texto alternativo. */
export function qrSvg(text: string, label = 'Código QR'): string {
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  let path = '';
  data.forEach((row, y) => {
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < size && row[x]) x++;
      path += `M${start} ${y}h${x - start}v1h${start - x}z`;
    }
  });
  const safe = label.replace(/[&<>"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${safe}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
