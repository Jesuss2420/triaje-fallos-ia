import type { Fallo } from './tipos';

export const PROMPT_SISTEMA = `Eres un ingeniero de QA que clasifica fallos de pruebas automatizadas.
Responde SOLO con un objeto JSON con estas claves:
- categoria: "defecto_producto" | "prueba_inestable" | "entorno" | "prueba_desactualizada"
- prioridad: "alta" | "media" | "baja"
- resumen: una o dos frases en español
- siguientePaso: una acción concreta en español
- confianza: número de 0 a 1

Criterios:
- defecto_producto: la aplicación responde mal (valor, texto o código de estado distinto del esperado).
- prueba_inestable: falla de forma intermitente, pasa al reintentar o es un problema de sincronización.
- entorno: el servidor, la red, el navegador o una dependencia no están disponibles.
- prueba_desactualizada: la prueba busca un elemento o paso que ya no existe tras un cambio legítimo.
- prioridad alta: afecta a login, pagos, pedidos o importes, o el entorno entero está caído.

Reglas estrictas:
- No inventes ficheros, rutas, códigos de estado, números de línea ni causas que no estén en el fallo.
- Si no estás seguro, baja la confianza en lugar de adivinar.`;

export function promptUsuario(f: Fallo, errorAnonimizado: string): string {
  return [
    `Prueba: ${f.prueba}`,
    `Fichero: ${f.archivo}`,
    f.proyecto ? `Proyecto: ${f.proyecto}` : '',
    `Estado: ${f.estado}`,
    `Reintentos: ${f.reintentos}`,
    `Duración: ${f.duracionMs} ms`,
    'Error:',
    errorAnonimizado.slice(0, 3000),
  ]
    .filter(Boolean)
    .join('\n');
}
