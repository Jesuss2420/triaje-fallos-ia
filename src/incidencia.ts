import type { Resultado } from './tipos';

const NOMBRES = {
  defecto_producto: 'Defecto del producto',
  prueba_inestable: 'Prueba inestable',
  entorno: 'Problema de entorno',
  prueba_desactualizada: 'Prueba desactualizada',
} as const;

export function requiereIncidencia(r: Resultado): boolean {
  return r.clasificacion.categoria === 'defecto_producto' || r.clasificacion.prioridad === 'alta';
}

/** Redacta la incidencia en Markdown, lista para GitHub Issues o Jira. */
export function redactarIncidencia(r: Resultado, error: string, archivo: string) {
  const c = r.clasificacion;
  const titulo = `[${NOMBRES[c.categoria]}] ${r.prueba}`.slice(0, 120);
  const cuerpo = [
    `**Categoría:** ${NOMBRES[c.categoria]}  `,
    `**Prioridad:** ${c.prioridad}  `,
    `**Confianza:** ${Math.round(c.confianza * 100)} %  `,
    `**Clasificado por:** ${r.fuente === 'llm' ? `modelo (${r.modelo})` : 'reglas'}`,
    '',
    '## Resumen',
    c.resumen,
    '',
    '## Siguiente paso',
    c.siguientePaso,
    '',
    '## Prueba',
    `\`${archivo}\` · ${r.prueba}`,
    '',
    '## Error',
    '```',
    error.slice(0, 2000),
    '```',
    ...(r.avisos.length ? ['', '## Avisos del triaje', ...r.avisos.map((a) => `- ${a}`)] : []),
    '',
    '_Incidencia generada automáticamente. Revísala antes de asignarla._',
  ].join('\n');
  return { titulo, cuerpo, etiquetas: ['triaje-automatico', c.categoria, `prioridad-${c.prioridad}`] };
}
