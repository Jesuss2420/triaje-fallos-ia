// Envía un informe JSON de Playwright al webhook de n8n y muestra el resumen.
// Uso: node scripts/enviar-informe.mjs informes/resultados.json http://localhost:5678/webhook/triaje-fallos
import { readFileSync } from 'node:fs';

const [ruta = 'informes/resultados.json', url = process.env.N8N_WEBHOOK_URL] = process.argv.slice(2);
if (!url) {
  console.error('Falta la URL del webhook (segundo argumento o N8N_WEBHOOK_URL).');
  process.exit(1);
}
const res = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: readFileSync(ruta, 'utf8'),
  signal: AbortSignal.timeout(300_000),
});
const datos = await res.json();
if (!res.ok) {
  console.error(`El webhook respondió ${res.status}:`, datos);
  process.exit(1);
}
const r = datos.resumen;
console.log(`Fallos: ${r.fallos} · incidencias: ${r.requierenIncidencia} · modelo: ${r.modelo}`);
for (const [cat, n] of Object.entries(r.porCategoria)) console.log(`  ${cat}: ${n}`);
for (const t of datos.incidencias ?? []) console.log(`  → ${t}`);
