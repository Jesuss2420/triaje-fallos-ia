# Triaje automático de fallos de pruebas con n8n y un LLM

Cuando una batería de pruebas falla en integración continua, alguien tiene que
mirar cada fallo y decidir si es un defecto del producto, una prueba inestable,
un problema del entorno o una prueba que se ha quedado desactualizada. Este
proyecto lo automatiza:

1. GitHub Actions envía el informe de Playwright a un **webhook de n8n**.
2. n8n llama al **servicio de triaje**, que clasifica cada fallo con un **LLM**
   (por defecto Ollama en local, gratis y sin sacar datos del equipo).
3. Los defectos y los fallos de prioridad alta se convierten en **incidencias de
   GitHub** redactadas con resumen, siguiente paso y traza.
4. Un **banco de evaluación** mide si el modelo acierta, cuánto tarda y si se
   inventa datos.

> Proyecto de demostración, no de cliente. Lo complementa
> [qa-automatizacion-tienda](../qa-automatizacion-tienda), cuyas pruebas son las
> que se clasifican.

![Flujo en n8n](docs/img/flujo-n8n.webp)

## Arquitectura

```
GitHub Actions ──POST informe──▶ n8n (webhook)
                                   │
                                   ▼
                          Configuración (URL, repositorio)
                                   │
                                   ▼
                   Servicio de triaje (Node + TypeScript)
                    ├─ anonimiza el error
                    ├─ pregunta al LLM con un esquema JSON
                    ├─ valida y reintenta
                    ├─ detecta invenciones
                    └─ recurre a reglas si el modelo falla
                                   │
              ┌────────────────────┴─────────────────────┐
              ▼                                          ▼
   Responder al CI con el resumen      Un elemento por fallo ─▶ ¿Necesita incidencia?
                                                                         │
                                                                         ▼
                                                           Crear incidencia en GitHub
```

## Salvaguardas del LLM

Es la parte que interesa a un puesto de QA con IA: no se confía en el modelo
sin comprobarlo.

| Riesgo                              | Qué hace el servicio                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Fuga de datos sensibles             | Anonimiza tokens, JWT, claves, contraseñas y correos antes de enviar nada al modelo y antes de escribir la incidencia                      |
| Respuesta con formato roto          | Pide salida con esquema JSON, la valida campo a campo, repara JSON envuelto en texto y reintenta una vez                                   |
| Categorías o valores inventados     | Solo acepta las categorías, prioridades y rangos del esquema                                                                               |
| Datos falsos con apariencia exacta  | Busca ficheros, rutas de API, códigos HTTP y números de línea que no estén en el fallo. Si los hay, sustituye el texto y baja la confianza |
| Modelo caído o lento                | Tiempo límite, reintento y respaldo por reglas: el triaje nunca se para                                                                    |
| Decisiones automáticas sin revisión | Cada incidencia indica quién la clasificó (modelo o reglas), su confianza y los avisos. Además, pide revisión humana                       |

## Puesta en marcha (Docker)

Requisitos: Docker Desktop y unos 4 GB libres para el modelo.

```bash
docker compose up -d          # Ollama, descarga del modelo, triaje y n8n
```

1. Abre http://localhost:5678 y crea tu usuario de n8n.
2. Ve a **Workflows › Import from file** y elige `n8n/flujo-triaje.json`.
3. Crea una credencial **Header Auth** llamada `GitHub (token)` con el nombre
   `Authorization` y el valor `Bearer <tu token>`. El token debe tener permiso
   para crear issues en el repositorio.
4. En el nodo **Configuración**, escribe tu repositorio (`usuario/repositorio`).
   Si lo dejas vacío, el flujo clasifica pero no crea incidencias.
5. Publica el flujo.

Prueba con el informe de ejemplo:

```bash
node scripts/enviar-informe.mjs ejemplos/informe-playwright-con-fallos.json http://localhost:5678/webhook/triaje-fallos
```

## Sin Docker

```bash
npm install
npm start                                     # triaje en http://localhost:8787, por reglas
LLM_PROVEEDOR=ollama LLM_MODELO=qwen2.5:3b npm start   # con Ollama instalado en local
```

Variables: `LLM_PROVEEDOR` (`ollama`, `openai` o `ninguno`), `LLM_URL`,
`LLM_MODELO`, `LLM_API_KEY` (solo para APIs compatibles con OpenAI) y
`LLM_TIMEOUT_MS`.

## Conectarlo con la tienda

En el workflow de la tienda, después de las pruebas:

```yaml
- name: Triaje de fallos
  if: failure()
  run: node scripts/enviar-informe.mjs informes/resultados.json ${{ secrets.N8N_WEBHOOK_URL }}
```

## Pruebas y evaluación

```bash
npm test          # 28 pruebas unitarias e integración con un Ollama simulado
npm run evaluar   # banco de evaluación: reglas por defecto
LLM_PROVEEDOR=ollama LLM_MODELO=qwen2.5:3b npm run evaluar   # con el modelo
```

El banco usa `evaluacion/dataset.json`: 32 fallos sintéticos etiquetados a mano,
8 por categoría, con varios casos ambiguos marcados. Mide el acierto en
categoría y prioridad, la precisión y la exhaustividad por categoría, la matriz
de confusión, la tasa de respuestas reparadas o con invenciones y la latencia.
El informe se guarda en `informes/`.

**Resultados de la línea base (reglas):** 93,8 % de acierto en categoría y
96,9 % en prioridad. Fallan 2 de 32 casos, los dos ambiguos de "prueba
desactualizada". Hay que leer esta cifra con cuidado: las reglas y el conjunto
se escribieron a la vez, así que es optimista. La comparación que importa es la
del modelo contra este mismo conjunto, y se ejecuta en local con Ollama.

## Qué se ha verificado

- 28 pruebas: anonimización, validación, detección de invenciones, reglas,
  reintentos, respaldo, tiempo límite y extracción del informe de Playwright.
  Incluye pruebas contra un servidor HTTP que imita a Ollama.
- El flujo se importó y se publicó en n8n 2.x. Recibió el informe de ejemplo,
  respondió con el resumen y creó las 3 incidencias esperadas contra una API de
  GitHub simulada, con título, cuerpo, etiquetas y cabecera de autorización
  correctos.
- No se ha ejecutado aún con un modelo real en este entorno. Para eso hace falta
  Ollama en local, y está documentado arriba.

## Estructura

```
src/            Servicio de triaje (clasificador, salvaguardas, proveedores, servidor)
evaluacion/     Conjunto etiquetado y banco de evaluación
tests/          Pruebas con node:test
n8n/            Flujo exportado y plantilla de credencial
scripts/        Envío del informe al webhook
ejemplos/       Informe de Playwright con fallos para probar
```

## Autoría

Proyecto de Jesús Vázquez Okomo, desarrollado con ayuda de un asistente de IA
bajo su dirección. El diseño de las salvaguardas y el banco de evaluación son
lo que permite comprobar el resultado.
