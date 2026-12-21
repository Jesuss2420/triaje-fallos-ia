import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import { anonimizar } from '../src/anonimizar';
import { clasificar } from '../src/clasificador';
import { extraerDePlaywright, extraerFallos } from '../src/extraer';
import { redactarIncidencia, requiereIncidencia } from '../src/incidencia';
import { buscarInvenciones } from '../src/invenciones';
import { ollama, type ProveedorLlm } from '../src/proveedores';
import { clasificarPorReglas } from '../src/reglas';
import type { Fallo } from '../src/tipos';
import { validarRespuesta } from '../src/validar';

const fallo = (parcial: Partial<Fallo> = {}): Fallo => ({
  id: 'F1',
  prueba: 'Compra › confirmar el pedido',
  archivo: 'tests/e2e/compra.spec.ts',
  estado: 'failed',
  error: 'Error: expect(received).toBe(expected)\nExpected: 201\nReceived: 500',
  reintentos: 0,
  duracionMs: 100,
  ...parcial,
});

const valida = {
  categoria: 'defecto_producto',
  prioridad: 'alta',
  resumen: 'La API devuelve 500 al confirmar el pedido en lugar de 201.',
  siguientePaso: 'Revisar el registro del servidor y reproducir la petición.',
  confianza: 0.9,
};

/** Proveedor falso que devuelve respuestas preparadas y guarda lo que recibe. */
function falso(respuestas: Array<string | Error>): ProveedorLlm & { recibido: string[] } {
  const recibido: string[] = [];
  return {
    nombre: 'falso',
    recibido,
    async completar(_s, u) {
      recibido.push(u);
      const r = respuestas.shift() ?? new Error('sin más respuestas');
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

describe('anonimizar', () => {
  test('oculta tokens, correos, claves y contraseñas', () => {
    const t = anonimizar(
      'Authorization: Bearer abc.def.ghijkl123 user=cliente@tienda.test password=Secreta1 ghp_1234567890abcdefghijABCD token: ' +
        'a'.repeat(40),
    );
    assert.doesNotMatch(t, /abc\.def|cliente@tienda|Secreta1|ghp_|a{40}/);
    assert.match(t, /Bearer \[OCULTO\]/);
    assert.match(t, /\[CORREO\]/);
  });

  test('no toca un error normal', () => {
    const e = 'Error: expect(received).toBe(expected)\nExpected: 201\nReceived: 500';
    assert.equal(anonimizar(e), e);
  });
});

describe('validarRespuesta', () => {
  test('acepta una respuesta correcta', () => {
    const v = validarRespuesta(JSON.stringify(valida));
    assert.ok(v.ok);
    assert.equal(v.ok && v.reparado, false);
  });

  test('repara JSON envuelto en texto o en ```json', () => {
    const v = validarRespuesta('Claro, aquí tienes:\n```json\n' + JSON.stringify(valida) + '\n```');
    assert.ok(v.ok && v.reparado);
  });

  for (const [caso, cambio] of [
    ['categoría inventada', { categoria: 'bug' }],
    ['prioridad no válida', { prioridad: 'urgente' }],
    ['confianza fuera de rango', { confianza: 7 }],
    ['resumen vacío', { resumen: '' }],
  ] as const) {
    test(`rechaza: ${caso}`, () => {
      assert.equal(validarRespuesta(JSON.stringify({ ...valida, ...cambio })).ok, false);
    });
  }

  test('rechaza texto sin JSON', () => {
    assert.equal(validarRespuesta('No sé qué pasa con esta prueba').ok, false);
  });
});

describe('buscarInvenciones', () => {
  test('detecta ficheros, rutas y códigos que no están en el fallo', () => {
    const avisos = buscarInvenciones(fallo(), {
      ...valida,
      resumen: 'Falla en src/pedidos.ts línea 42 al llamar a /api/pagos con 404.',
    } as never);
    assert.equal(avisos.length, 4);
  });

  test('no avisa si los datos salen del fallo', () => {
    assert.deepEqual(buscarInvenciones(fallo(), valida as never), []);
  });
});

describe('reglas', () => {
  const casos: Array<[string, Partial<Fallo>, string]> = [
    ['conexión rechazada', { error: 'connect ECONNREFUSED 127.0.0.1:4321' }, 'entorno'],
    ['pasó al reintentar', { estado: 'flaky', reintentos: 1 }, 'prueba_inestable'],
    [
      'localizador ambiguo',
      { error: "strict mode violation: getByRole('button') resolved to 6 elements" },
      'prueba_desactualizada',
    ],
    ['aserción de valor', {}, 'defecto_producto'],
  ];
  for (const [nombre, f, esperado] of casos) {
    test(nombre, () => assert.equal(clasificarPorReglas(fallo(f)).categoria, esperado));
  }

  test('un defecto en el pedido es prioridad alta', () => {
    assert.equal(clasificarPorReglas(fallo()).prioridad, 'alta');
  });
});

describe('clasificar (salvaguardas)', () => {
  test('usa la respuesta del modelo si es válida', async () => {
    const r = await clasificar(fallo(), falso([JSON.stringify(valida)]));
    assert.equal(r.fuente, 'llm');
    assert.equal(r.clasificacion.categoria, 'defecto_producto');
    assert.deepEqual(r.avisos, []);
  });

  test('anonimiza el error antes de enviarlo al modelo', async () => {
    const p = falso([JSON.stringify(valida)]);
    await clasificar(fallo({ error: 'fallo con Bearer supersecreto123456 y admin@empresa.es' }), p);
    assert.doesNotMatch(p.recibido[0] ?? '', /supersecreto|admin@empresa/);
  });

  test('reintenta una vez si la primera respuesta no es válida', async () => {
    const r = await clasificar(fallo(), falso(['no es json', JSON.stringify(valida)]));
    assert.equal(r.fuente, 'llm');
    assert.match(r.avisos[0] ?? '', /intento 1: respuesta no válida/);
  });

  test('si el modelo falla dos veces, clasifica por reglas', async () => {
    const r = await clasificar(fallo(), falso(['{}', new Error('el modelo respondió 500')]));
    assert.equal(r.fuente, 'reglas');
    assert.equal(r.clasificacion.categoria, 'defecto_producto');
    assert.ok(r.avisos.some((a) => a.includes('clasificado por reglas')));
  });

  test('si el modelo inventa datos, se sustituye el texto y baja la confianza', async () => {
    const inventada = { ...valida, resumen: 'El error está en src/pagos.ts línea 88.', confianza: 0.95 };
    const r = await clasificar(fallo(), falso([JSON.stringify(inventada)]));
    assert.equal(r.fuente, 'llm');
    assert.ok(r.avisos.some((a) => a.startsWith('posible invención')));
    assert.doesNotMatch(r.clasificacion.resumen, /pagos\.ts/);
    assert.ok(r.clasificacion.confianza <= 0.5);
  });

  test('avisa si la confianza es baja', async () => {
    const r = await clasificar(fallo(), falso([JSON.stringify({ ...valida, confianza: 0.2 })]));
    assert.ok(r.avisos.some((a) => a.startsWith('confianza baja')));
  });

  test('sin modelo, clasifica por reglas y lo indica', async () => {
    const r = await clasificar(fallo(), null);
    assert.equal(r.fuente, 'reglas');
  });
});

describe('proveedor Ollama (contra un servidor falso)', () => {
  test('envía el esquema JSON, temperatura 0 y lee message.content', async () => {
    let peticion: Record<string, unknown> = {};
    const srv = createServer(async (req, res) => {
      const trozos: Buffer[] = [];
      for await (const t of req) trozos.push(t as Buffer);
      peticion = JSON.parse(Buffer.concat(trozos).toString());
      res.end(JSON.stringify({ message: { content: JSON.stringify(valida) } }));
    });
    await new Promise<void>((ok) => srv.listen(0, ok));
    const { port } = srv.address() as AddressInfo;
    try {
      const p = ollama({ proveedor: 'ollama', url: `http://127.0.0.1:${port}`, modelo: 'qwen2.5:3b', timeoutMs: 5000 });
      const r = await clasificar(fallo(), p);
      assert.equal(r.fuente, 'llm');
      assert.equal(peticion.model, 'qwen2.5:3b');
      assert.equal((peticion.options as { temperature: number }).temperature, 0);
      assert.ok(peticion.format && typeof peticion.format === 'object');
    } finally {
      srv.close();
    }
  });

  test('un modelo que no responde a tiempo cae a reglas', async () => {
    const srv = createServer(() => {
      /* nunca responde */
    });
    await new Promise<void>((ok) => srv.listen(0, ok));
    const { port } = srv.address() as AddressInfo;
    try {
      const p = ollama({ proveedor: 'ollama', url: `http://127.0.0.1:${port}`, modelo: 'x', timeoutMs: 200 });
      const r = await clasificar(fallo(), p);
      assert.equal(r.fuente, 'reglas');
    } finally {
      srv.closeAllConnections();
      srv.close();
    }
  });
});

describe('extraer e incidencias', () => {
  const informe = {
    suites: [
      {
        title: 'compra.spec.ts',
        file: 'tests/e2e/compra.spec.ts',
        specs: [
          {
            title: 'confirmar pedido',
            file: 'tests/e2e/compra.spec.ts',
            tests: [
              {
                projectName: 'e2e',
                status: 'unexpected',
                results: [{ status: 'failed', duration: 120, error: { message: '\u001b[31mExpected: 201\u001b[39m' } }],
              },
            ],
          },
          {
            title: 'pasa',
            tests: [{ projectName: 'e2e', status: 'expected', results: [{ status: 'passed' }] }],
          },
          {
            title: 'intermitente',
            tests: [
              {
                projectName: 'e2e',
                status: 'flaky',
                results: [
                  { status: 'failed', duration: 50, error: { message: 'Timeout' } },
                  { status: 'passed', duration: 40 },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  test('solo extrae fallos y quita los colores ANSI', () => {
    const f = extraerDePlaywright(informe);
    assert.equal(f.length, 2);
    assert.equal(f[0]?.error, 'Expected: 201');
    assert.equal(f[1]?.estado, 'flaky');
    assert.equal(f[1]?.reintentos, 1);
  });

  test('acepta { fallos } y rechaza formatos desconocidos', () => {
    assert.equal(extraerFallos({ fallos: [fallo()] }).length, 1);
    assert.throws(() => extraerFallos({ otra: 1 }), /formato no reconocido/);
  });

  test('redacta la incidencia con prioridad y etiquetas', async () => {
    const r = await clasificar(fallo(), null);
    assert.ok(requiereIncidencia(r));
    const inc = redactarIncidencia(r, 'Expected: 201', 'tests/e2e/compra.spec.ts');
    assert.match(inc.titulo, /^\[Defecto del producto\]/);
    assert.ok(inc.etiquetas.includes('prioridad-alta'));
    assert.match(inc.cuerpo, /Revísala antes de asignarla/);
  });
});
