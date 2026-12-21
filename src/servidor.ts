import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { anonimizar } from './anonimizar';
import { clasificar, clasificarTodos } from './clasificador';
import { extraerFallos } from './extraer';
import { redactarIncidencia, requiereIncidencia } from './incidencia';
import { configDesdeEntorno, crearProveedor } from './proveedores';
import type { Fallo } from './tipos';

/**
 * Servicio de triaje. n8n lo llama por HTTP:
 *   POST /triaje     informe de Playwright o { fallos: [...] } -> resultados e incidencias
 *   POST /clasificar { fallo } -> un resultado
 *   GET  /salud
 */
const config = configDesdeEntorno();
const proveedor = crearProveedor(config);
const PUERTO = Number(process.env.PORT ?? 8787);
const LIMITE_BYTES = 5 * 1024 * 1024;

function enviar(res: ServerResponse, estado: number, cuerpo: unknown) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(cuerpo));
}

async function leerJson(req: IncomingMessage): Promise<unknown> {
  const trozos: Buffer[] = [];
  let total = 0;
  for await (const t of req) {
    total += (t as Buffer).length;
    if (total > LIMITE_BYTES) throw new Error('el informe supera 5 MB');
    trozos.push(t as Buffer);
  }
  return JSON.parse(Buffer.concat(trozos).toString('utf8') || '{}');
}

export async function triaje(cuerpo: unknown) {
  const fallos = extraerFallos(cuerpo);
  const resultados = await clasificarTodos(fallos, proveedor);
  const porId = new Map<string, Fallo>(fallos.map((f) => [f.id, f]));
  const conIncidencia = resultados.map((r) => {
    const f = porId.get(r.falloId);
    const necesita = requiereIncidencia(r);
    return {
      ...r,
      requiereIncidencia: necesita,
      // El texto de la incidencia también va anonimizado: puede acabar en un repositorio público.
      incidencia: necesita && f ? redactarIncidencia(r, anonimizar(f.error), f.archivo) : null,
    };
  });
  const porCategoria: Record<string, number> = {};
  for (const r of resultados)
    porCategoria[r.clasificacion.categoria] = (porCategoria[r.clasificacion.categoria] ?? 0) + 1;
  return {
    resumen: {
      fallos: fallos.length,
      porCategoria,
      requierenIncidencia: conIncidencia.filter((r) => r.requiereIncidencia).length,
      clasificadosPorModelo: resultados.filter((r) => r.fuente === 'llm').length,
      modelo: proveedor?.nombre ?? 'reglas',
    },
    resultados: conIncidencia,
  };
}

const servidor = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/salud') {
      return enviar(res, 200, { estado: 'ok', modelo: proveedor?.nombre ?? 'reglas' });
    }
    if (req.method === 'POST' && req.url === '/triaje') {
      return enviar(res, 200, await triaje(await leerJson(req)));
    }
    if (req.method === 'POST' && req.url === '/clasificar') {
      const cuerpo = (await leerJson(req)) as { fallo?: Fallo };
      if (!cuerpo.fallo) return enviar(res, 400, { error: 'falta "fallo"' });
      return enviar(res, 200, await clasificar(cuerpo.fallo, proveedor));
    }
    enviar(res, 404, { error: 'ruta no encontrada' });
  } catch (e) {
    enviar(res, 400, { error: e instanceof Error ? e.message : String(e) });
  }
});

if (require.main === module) {
  servidor.listen(PUERTO, () => {
    console.log(`Triaje en http://localhost:${PUERTO} · modelo: ${proveedor?.nombre ?? 'reglas (sin LLM)'}`);
  });
}
