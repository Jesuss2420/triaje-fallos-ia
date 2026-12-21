/** Un fallo de prueba tal como llega del informe (Playwright u otro runner). */
export interface Fallo {
  id: string;
  prueba: string;
  archivo: string;
  proyecto?: string;
  /** failed | timedOut | flaky (falló y pasó al reintentar) */
  estado: 'failed' | 'timedOut' | 'flaky';
  error: string;
  reintentos: number;
  duracionMs: number;
}

export const CATEGORIAS = ['defecto_producto', 'prueba_inestable', 'entorno', 'prueba_desactualizada'] as const;
export type Categoria = (typeof CATEGORIAS)[number];

export const PRIORIDADES = ['alta', 'media', 'baja'] as const;
export type Prioridad = (typeof PRIORIDADES)[number];

/** Lo que debe devolver el modelo (y las reglas de respaldo). */
export interface Clasificacion {
  categoria: Categoria;
  prioridad: Prioridad;
  /** Una o dos frases, sin inventar datos que no estén en el fallo. */
  resumen: string;
  siguientePaso: string;
  /** 0 a 1 */
  confianza: number;
}

export type Fuente = 'llm' | 'reglas';

export interface Resultado {
  falloId: string;
  prueba: string;
  clasificacion: Clasificacion;
  fuente: Fuente;
  /** Avisos de las salvaguardas: JSON reparado, posibles invenciones, respaldo por reglas... */
  avisos: string[];
  latenciaMs: number;
  modelo: string;
}
