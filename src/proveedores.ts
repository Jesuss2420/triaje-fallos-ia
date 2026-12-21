import { ESQUEMA_JSON } from './validar';

/** Un proveedor recibe los mensajes y devuelve el texto crudo del modelo. */
export interface ProveedorLlm {
  nombre: string;
  completar(sistema: string, usuario: string): Promise<string>;
}

export interface ConfigLlm {
  proveedor: 'ollama' | 'openai' | 'ninguno';
  url: string;
  modelo: string;
  apiKey?: string;
  timeoutMs: number;
}

export function configDesdeEntorno(env = process.env): ConfigLlm {
  const proveedor = (env.LLM_PROVEEDOR ?? 'ninguno') as ConfigLlm['proveedor'];
  return {
    proveedor,
    url: env.LLM_URL ?? (proveedor === 'openai' ? 'https://api.openai.com' : 'http://localhost:11434'),
    modelo: env.LLM_MODELO ?? 'qwen2.5:3b',
    apiKey: env.LLM_API_KEY,
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 60_000),
  };
}

async function postJson(url: string, cuerpo: unknown, timeoutMs: number, cabeceras: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...cabeceras },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`el modelo respondió ${res.status}`);
  return (await res.json()) as unknown;
}

/** Ollama en local: gratis y sin que los datos salgan del equipo. */
export function ollama(c: ConfigLlm): ProveedorLlm {
  return {
    nombre: `ollama/${c.modelo}`,
    async completar(sistema, usuario) {
      const r = (await postJson(
        `${c.url}/api/chat`,
        {
          model: c.modelo,
          stream: false,
          format: ESQUEMA_JSON,
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: sistema },
            { role: 'user', content: usuario },
          ],
        },
        c.timeoutMs,
      )) as { message?: { content?: string } };
      return r.message?.content ?? '';
    },
  };
}

/** Cualquier API compatible con OpenAI (OpenAI, Groq, LM Studio, vLLM...). */
export function openaiCompatible(c: ConfigLlm): ProveedorLlm {
  return {
    nombre: `openai/${c.modelo}`,
    async completar(sistema, usuario) {
      const r = (await postJson(
        `${c.url}/v1/chat/completions`,
        {
          model: c.modelo,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: sistema },
            { role: 'user', content: usuario },
          ],
        },
        c.timeoutMs,
        c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {},
      )) as { choices?: Array<{ message?: { content?: string } }> };
      return r.choices?.[0]?.message?.content ?? '';
    },
  };
}

export function crearProveedor(c: ConfigLlm): ProveedorLlm | null {
  if (c.proveedor === 'ollama') return ollama(c);
  if (c.proveedor === 'openai') return openaiCompatible(c);
  return null;
}
