import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { clasificar } from '../src/clasificador';
import { configDesdeEntorno, crearProveedor } from '../src/proveedores';
import { CATEGORIAS, type Categoria, type Fallo, type Prioridad, type Resultado } from '../src/tipos';

/**
 * Banco de evaluación: pasa el conjunto etiquetado por el clasificador y mide
 * la calidad. Se ejecuta igual con reglas (línea base) o con un modelo real.
 *
 *   npm run evaluar                       # reglas
 *   LLM_PROVEEDOR=ollama npm run evaluar  # modelo local
 */

interface Caso {
  esperado: { categoria: Categoria; prioridad: Prioridad };
  nota?: string;
  fallo: Fallo;
}

const percentil = (v: number[], p: number) => {
  const o = [...v].sort((a, b) => a - b);
  return o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)] ?? 0;
};
const pct = (n: number) => `${(n * 100).toFixed(1)} %`;

async function main() {
  const { casos } = JSON.parse(readFileSync('evaluacion/dataset.json', 'utf8')) as { casos: Caso[] };
  const config = configDesdeEntorno();
  const proveedor = crearProveedor(config);
  const etiqueta = proveedor?.nombre ?? 'reglas';
  console.log(`Evaluando ${casos.length} casos con ${etiqueta}…`);

  const filas: Array<{ caso: Caso; r: Resultado }> = [];
  for (const caso of casos) {
    const r = await clasificar(caso.fallo, proveedor);
    filas.push({ caso, r });
    const ok = r.clasificacion.categoria === caso.esperado.categoria ? '✓' : '✗';
    console.log(`  ${ok} ${caso.fallo.id} ${r.clasificacion.categoria} (esperado ${caso.esperado.categoria})`);
  }

  const n = filas.length;
  const aciertoCat = filas.filter((f) => f.r.clasificacion.categoria === f.caso.esperado.categoria).length / n;
  const aciertoPri = filas.filter((f) => f.r.clasificacion.prioridad === f.caso.esperado.prioridad).length / n;
  const porModelo = filas.filter((f) => f.r.fuente === 'llm').length / n;
  const conInvencion = filas.filter((f) => f.r.avisos.some((a) => a.startsWith('posible invención'))).length / n;
  const jsonReparado = filas.filter((f) => f.r.avisos.some((a) => a.startsWith('JSON reparado'))).length / n;
  const latencias = filas.map((f) => f.r.latenciaMs);

  const matriz: Record<string, Record<string, number>> = {};
  for (const e of CATEGORIAS) matriz[e] = Object.fromEntries(CATEGORIAS.map((p) => [p, 0]));
  for (const f of filas) {
    const fila = matriz[f.caso.esperado.categoria];
    if (fila) fila[f.r.clasificacion.categoria] = (fila[f.r.clasificacion.categoria] ?? 0) + 1;
  }
  const porCategoria = CATEGORIAS.map((c) => {
    const vp = matriz[c]?.[c] ?? 0;
    const predichos = CATEGORIAS.reduce((s, e) => s + (matriz[e]?.[c] ?? 0), 0);
    const reales = CATEGORIAS.reduce((s, p) => s + (matriz[c]?.[p] ?? 0), 0);
    return { categoria: c, precision: predichos ? vp / predichos : 0, exhaustividad: reales ? vp / reales : 0 };
  });

  const informe = {
    fecha: new Date().toISOString(),
    clasificador: etiqueta,
    casos: n,
    aciertoCategoria: aciertoCat,
    aciertoPrioridad: aciertoPri,
    respondidoPorModelo: porModelo,
    conPosibleInvencion: conInvencion,
    jsonReparado,
    latenciaMs: { p50: percentil(latencias, 50), p95: percentil(latencias, 95) },
    porCategoria,
    matriz,
    errores: filas
      .filter((f) => f.r.clasificacion.categoria !== f.caso.esperado.categoria)
      .map((f) => ({
        id: f.caso.fallo.id,
        esperado: f.caso.esperado.categoria,
        obtenido: f.r.clasificacion.categoria,
        nota: f.caso.nota ?? '',
      })),
  };

  const md = [
    `# Evaluación del triaje: ${etiqueta}`,
    '',
    `Fecha: ${informe.fecha.slice(0, 10)} · Casos: ${n}`,
    '',
    '| Métrica | Valor |',
    '| ------- | ----- |',
    `| Acierto en categoría | ${pct(aciertoCat)} |`,
    `| Acierto en prioridad | ${pct(aciertoPri)} |`,
    `| Respondido por el modelo (sin recurrir a reglas) | ${pct(porModelo)} |`,
    `| Respuestas con posible invención | ${pct(conInvencion)} |`,
    `| JSON que hubo que reparar | ${pct(jsonReparado)} |`,
    `| Latencia p50 / p95 | ${informe.latenciaMs.p50} / ${informe.latenciaMs.p95} ms |`,
    '',
    '## Por categoría',
    '',
    '| Categoría | Precisión | Exhaustividad |',
    '| --------- | --------- | ------------- |',
    ...porCategoria.map((c) => `| ${c.categoria} | ${pct(c.precision)} | ${pct(c.exhaustividad)} |`),
    '',
    '## Matriz de confusión (filas: esperado, columnas: obtenido)',
    '',
    `| | ${CATEGORIAS.join(' | ')} |`,
    `| --- | ${CATEGORIAS.map(() => '---').join(' | ')} |`,
    ...CATEGORIAS.map((e) => `| ${e} | ${CATEGORIAS.map((p) => matriz[e]?.[p] ?? 0).join(' | ')} |`),
    '',
    '## Fallos de clasificación',
    '',
    ...(informe.errores.length
      ? informe.errores.map(
          (e) => `- ${e.id}: esperado ${e.esperado}, obtenido ${e.obtenido}${e.nota ? ` (${e.nota})` : ''}`,
        )
      : ['Ninguno.']),
    '',
  ].join('\n');

  mkdirSync('informes', { recursive: true });
  const nombre = etiqueta.replace(/[^\w.-]+/g, '_');
  writeFileSync(`informes/evaluacion-${nombre}.json`, JSON.stringify(informe, null, 2));
  writeFileSync(`informes/evaluacion-${nombre}.md`, md);
  console.log(`\n${md}`);

  const umbral = Number(process.env.EVAL_UMBRAL ?? 0);
  if (umbral && aciertoCat < umbral) {
    console.error(`El acierto (${pct(aciertoCat)}) está por debajo del umbral (${pct(umbral)}).`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
