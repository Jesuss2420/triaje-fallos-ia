import type { Clasificacion, Fallo } from './tipos';

/**
 * Detector sencillo de invenciones: busca en la respuesta del modelo datos
 * concretos (ficheros, rutas de API, códigos HTTP, números de línea) que no
 * aparecen en el fallo original. No demuestra que el resto sea cierto, pero
 * atrapa el tipo de invención más dañino en una incidencia: un dato falso
 * que parece exacto.
 */
const PATRONES = [
  { tipo: 'fichero', re: /\b[\w./-]+\.(?:ts|tsx|js|jsx|py|java|json|feature)\b/g },
  { tipo: 'ruta', re: /\/api\/[\w/-]+/g },
  { tipo: 'código HTTP', re: /\b[1-5]\d{2}\b/g },
  { tipo: 'línea', re: /\b(?:línea|line)\s+\d+\b/gi },
];

export function buscarInvenciones(fallo: Fallo, c: Clasificacion): string[] {
  const fuente = `${fallo.prueba} ${fallo.archivo} ${fallo.error} ${fallo.proyecto ?? ''}`.toLowerCase();
  const respuesta = `${c.resumen} ${c.siguientePaso}`;
  const avisos = new Set<string>();
  for (const { tipo, re } of PATRONES) {
    for (const m of respuesta.match(re) ?? []) {
      if (!fuente.includes(m.toLowerCase())) avisos.add(`posible invención (${tipo}): «${m}» no aparece en el fallo`);
    }
  }
  return [...avisos];
}
