/**
 * Quita datos sensibles antes de mandar nada a un modelo de lenguaje.
 * Los informes de pruebas a veces llevan tokens, correos o contraseñas en
 * las trazas, y no deben salir del entorno.
 */
const PATRONES: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, 'Bearer [OCULTO]'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '[JWT OCULTO]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g, '[CLAVE OCULTA]'],
  [/((?:password|passwd|clave|contraseña|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[OCULTO]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[CORREO]'],
  [/\b[a-f0-9]{32,}\b/gi, '[TOKEN OCULTO]'],
];

export function anonimizar(texto: string): string {
  return PATRONES.reduce((t, [patron, sustituto]) => t.replace(patron, sustituto), texto);
}
