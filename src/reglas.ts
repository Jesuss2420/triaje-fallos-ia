import type { Categoria, Clasificacion, Fallo, Prioridad } from './tipos';

/**
 * Clasificador por reglas. Tiene dos papeles:
 * 1. Respaldo: si el modelo no responde o devuelve algo no válido, el triaje sigue funcionando.
 * 2. Línea base: la evaluación compara el modelo contra estas reglas.
 */

const ENTORNO =
  /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EADDRINUSE|net::ERR_|socket hang up|getaddrinfo|\b50[234]\b|Bad Gateway|Service Unavailable|webServer|Executable doesn't exist|browserType\.launch|certificate|ENOSPC|out of memory|database is locked/i;

const DESACTUALIZADA =
  /strict mode violation|resolved to \d+ elements|waiting for (?:get|locator)|element\(s\) not found|not found in (?:the )?page|selector .* did not match|unknown step|Undefined step|missing step/i;

const INESTABLE =
  /Target (?:page, context or browser )?(?:has been )?closed|detached from the DOM|element is not stable|intercepts pointer events|Navigation interrupted|Execution context was destroyed/i;

const CRITICO = /pedido|pago|checkout|login|iniciar sesión|autentic|carrito|stock|total|importe/i;

function categoria(f: Fallo): { categoria: Categoria; confianza: number; motivo: string } {
  if (ENTORNO.test(f.error))
    return { categoria: 'entorno', confianza: 0.8, motivo: 'error de red, servidor o infraestructura' };
  if (f.estado === 'flaky')
    return { categoria: 'prueba_inestable', confianza: 0.85, motivo: 'falló y pasó al reintentar' };
  if (INESTABLE.test(f.error))
    return { categoria: 'prueba_inestable', confianza: 0.65, motivo: 'error típico de sincronización' };
  if (DESACTUALIZADA.test(f.error))
    return {
      categoria: 'prueba_desactualizada',
      confianza: 0.6,
      motivo: 'el localizador o el paso ya no coincide con la aplicación',
    };
  if (f.estado === 'timedOut')
    return { categoria: 'prueba_inestable', confianza: 0.5, motivo: 'tiempo de espera agotado' };
  return {
    categoria: 'defecto_producto',
    confianza: 0.55,
    motivo: 'la aserción no se cumple con la aplicación disponible',
  };
}

function prioridad(f: Fallo, c: Categoria): Prioridad {
  const texto = `${f.prueba} ${f.error}`;
  if (c === 'defecto_producto') return CRITICO.test(texto) || /\b5\d{2}\b/.test(f.error) ? 'alta' : 'media';
  if (c === 'entorno') return 'alta';
  if (c === 'prueba_desactualizada') return 'media';
  return 'baja';
}

const PASOS: Record<Categoria, string> = {
  defecto_producto: 'Reproducir a mano y abrir una incidencia con la traza adjunta.',
  prueba_inestable: 'Revisar esperas y sincronización; ejecutarla varias veces antes de culpar al producto.',
  entorno: 'Comprobar que el servidor y sus dependencias están levantados y relanzar.',
  prueba_desactualizada:
    'Comparar el localizador o el paso con la versión actual de la aplicación y actualizar la prueba.',
};

export function clasificarPorReglas(f: Fallo): Clasificacion {
  const c = categoria(f);
  const primeraLinea =
    f.error
      .split('\n')
      .find((l) => l.trim())
      ?.trim()
      .slice(0, 140) ?? 'sin mensaje';
  return {
    categoria: c.categoria,
    prioridad: prioridad(f, c.categoria),
    resumen: `«${f.prueba}»: ${c.motivo}. Error: ${primeraLinea}`.slice(0, 280),
    siguientePaso: PASOS[c.categoria],
    confianza: c.confianza,
  };
}
