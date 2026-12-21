import type { Fallo } from './tipos';

const ANSI = /\u001b\[[0-9;]*m/g;

interface PwResultado {
  status: string;
  retry?: number;
  duration?: number;
  error?: { message?: string };
  errors?: Array<{ message?: string }>;
}
interface PwTest {
  projectName?: string;
  status: string;
  expectedStatus?: string;
  results: PwResultado[];
}
interface PwSpec {
  title: string;
  file?: string;
  tests: PwTest[];
}
interface PwSuite {
  title?: string;
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}

/** Convierte un informe JSON de Playwright en la lista de fallos a clasificar. */
export function extraerDePlaywright(informe: { suites?: PwSuite[] }): Fallo[] {
  const fallos: Fallo[] = [];
  const recorrer = (suite: PwSuite, ruta: string[]) => {
    const titulo = suite.title && !suite.title.endsWith('.ts') ? [...ruta, suite.title] : ruta;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        // "unexpected" = falló cuando no debía; "flaky" = falló y luego pasó.
        if (t.status !== 'unexpected' && t.status !== 'flaky') continue;
        const conError = [...t.results].reverse().find((r) => r.error?.message || r.errors?.length);
        const mensaje = (conError?.error?.message ?? conError?.errors?.[0]?.message ?? 'sin mensaje').replace(ANSI, '');
        const ultimo = t.results[t.results.length - 1];
        fallos.push({
          id: `${spec.file ?? suite.file ?? 'desconocido'}::${[...titulo, spec.title].join(' › ')}::${t.projectName ?? ''}`,
          prueba: [...titulo, spec.title].join(' › '),
          archivo: spec.file ?? suite.file ?? 'desconocido',
          proyecto: t.projectName,
          estado: t.status === 'flaky' ? 'flaky' : ultimo?.status === 'timedOut' ? 'timedOut' : 'failed',
          error: mensaje.slice(0, 4000),
          reintentos: Math.max(0, t.results.length - 1),
          duracionMs: Math.round(t.results.reduce((s, r) => s + (r.duration ?? 0), 0)),
        });
      }
    }
    for (const s of suite.suites ?? []) recorrer(s, titulo);
  };
  for (const s of informe.suites ?? []) recorrer(s, []);
  return fallos;
}

/** Acepta un informe de Playwright o directamente { fallos: [...] }. */
export function extraerFallos(cuerpo: unknown): Fallo[] {
  if (cuerpo && typeof cuerpo === 'object') {
    const o = cuerpo as Record<string, unknown>;
    if (Array.isArray(o.fallos)) return o.fallos as Fallo[];
    if (Array.isArray(o.suites)) return extraerDePlaywright(o as { suites: PwSuite[] });
  }
  throw new Error('formato no reconocido: envía un informe JSON de Playwright o { "fallos": [...] }');
}
