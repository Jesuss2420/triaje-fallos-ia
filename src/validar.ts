import { CATEGORIAS, PRIORIDADES, type Clasificacion } from './tipos';

export type Validacion = { ok: true; valor: Clasificacion; reparado: boolean } | { ok: false; motivo: string };

/** Esquema JSON que se pasa a los modelos que admiten salida estructurada (Ollama, OpenAI). */
export const ESQUEMA_JSON = {
  type: 'object',
  properties: {
    categoria: { type: 'string', enum: [...CATEGORIAS] },
    prioridad: { type: 'string', enum: [...PRIORIDADES] },
    resumen: { type: 'string', maxLength: 280 },
    siguientePaso: { type: 'string', maxLength: 200 },
    confianza: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['categoria', 'prioridad', 'resumen', 'siguientePaso', 'confianza'],
  additionalProperties: false,
} as const;

/** Extrae el primer objeto JSON de un texto (los modelos a veces lo envuelven en ```json). */
function extraerJson(texto: string): { valor: unknown; reparado: boolean } | null {
  try {
    return { valor: JSON.parse(texto), reparado: false };
  } catch {
    const inicio = texto.indexOf('{');
    const fin = texto.lastIndexOf('}');
    if (inicio === -1 || fin <= inicio) return null;
    try {
      return { valor: JSON.parse(texto.slice(inicio, fin + 1)), reparado: true };
    } catch {
      return null;
    }
  }
}

/** Valida la respuesta del modelo contra el esquema. Nunca confía en ella sin comprobarla. */
export function validarRespuesta(texto: string): Validacion {
  const extraido = extraerJson(texto);
  if (!extraido) return { ok: false, motivo: 'la respuesta no contiene JSON válido' };
  const v = extraido.valor;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, motivo: 'el JSON no es un objeto' };
  const o = v as Record<string, unknown>;

  if (!CATEGORIAS.includes(o.categoria as never))
    return { ok: false, motivo: `categoría no válida: ${String(o.categoria)}` };
  if (!PRIORIDADES.includes(o.prioridad as never))
    return { ok: false, motivo: `prioridad no válida: ${String(o.prioridad)}` };
  if (typeof o.resumen !== 'string' || o.resumen.trim().length < 10)
    return { ok: false, motivo: 'resumen vacío o demasiado corto' };
  if (typeof o.siguientePaso !== 'string' || !o.siguientePaso.trim())
    return { ok: false, motivo: 'falta el siguiente paso' };
  const confianza = Number(o.confianza);
  if (!Number.isFinite(confianza) || confianza < 0 || confianza > 1)
    return { ok: false, motivo: 'confianza fuera de 0 a 1' };

  return {
    ok: true,
    reparado: extraido.reparado,
    valor: {
      categoria: o.categoria as Clasificacion['categoria'],
      prioridad: o.prioridad as Clasificacion['prioridad'],
      resumen: o.resumen.trim().slice(0, 280),
      siguientePaso: o.siguientePaso.trim().slice(0, 200),
      confianza,
    },
  };
}
