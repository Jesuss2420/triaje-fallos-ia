import { anonimizar } from './anonimizar';
import { buscarInvenciones } from './invenciones';
import { PROMPT_SISTEMA, promptUsuario } from './prompt';
import type { ProveedorLlm } from './proveedores';
import { clasificarPorReglas } from './reglas';
import type { Fallo, Resultado } from './tipos';
import { validarRespuesta } from './validar';

/** Confianza mínima para aceptar al modelo; por debajo se compara con las reglas. */
export const CONFIANZA_MINIMA = 0.4;

/**
 * Clasifica un fallo con estas salvaguardas, en orden:
 * 1. Anonimiza el error antes de enviarlo.
 * 2. Valida la respuesta contra el esquema y reintenta una vez si no es válida.
 * 3. Si el modelo falla o no responde, usa las reglas (el triaje nunca se para).
 * 4. Marca posibles invenciones y, si las hay, las quita del texto final.
 */
export async function clasificar(fallo: Fallo, proveedor: ProveedorLlm | null): Promise<Resultado> {
  const inicio = performance.now();
  const avisos: string[] = [];
  const base = { falloId: fallo.id, prueba: fallo.prueba };

  if (!proveedor) {
    return {
      ...base,
      clasificacion: clasificarPorReglas(fallo),
      fuente: 'reglas',
      avisos: ['sin modelo configurado: clasificado por reglas'],
      latenciaMs: Math.round(performance.now() - inicio),
      modelo: 'reglas',
    };
  }

  const usuario = promptUsuario(fallo, anonimizar(fallo.error));
  for (let intento = 1; intento <= 2; intento++) {
    try {
      const texto = await proveedor.completar(PROMPT_SISTEMA, usuario);
      const v = validarRespuesta(texto);
      if (!v.ok) {
        avisos.push(`intento ${intento}: respuesta no válida (${v.motivo})`);
        continue;
      }
      if (v.reparado) avisos.push('JSON reparado: el modelo añadió texto alrededor');
      const clasificacion = v.valor;

      const invenciones = buscarInvenciones(fallo, clasificacion);
      if (invenciones.length) {
        avisos.push(...invenciones);
        // Una incidencia con datos falsos hace más daño que una genérica:
        // se mantiene la categoría del modelo, pero el texto pasa a ser el de las reglas.
        const reglas = clasificarPorReglas(fallo);
        clasificacion.resumen = reglas.resumen;
        clasificacion.siguientePaso = reglas.siguientePaso;
        clasificacion.confianza = Math.min(clasificacion.confianza, 0.5);
      }

      if (clasificacion.confianza < CONFIANZA_MINIMA) {
        avisos.push(`confianza baja (${clasificacion.confianza}): revisar a mano`);
      }

      return {
        ...base,
        clasificacion,
        fuente: 'llm',
        avisos,
        latenciaMs: Math.round(performance.now() - inicio),
        modelo: proveedor.nombre,
      };
    } catch (e) {
      avisos.push(`intento ${intento}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  avisos.push('el modelo no dio una respuesta válida: clasificado por reglas');
  return {
    ...base,
    clasificacion: clasificarPorReglas(fallo),
    fuente: 'reglas',
    avisos,
    latenciaMs: Math.round(performance.now() - inicio),
    modelo: proveedor.nombre,
  };
}

export async function clasificarTodos(fallos: Fallo[], proveedor: ProveedorLlm | null): Promise<Resultado[]> {
  const resultados: Resultado[] = [];
  // En serie: un modelo local no gana nada con peticiones en paralelo.
  for (const f of fallos) resultados.push(await clasificar(f, proveedor));
  return resultados;
}
