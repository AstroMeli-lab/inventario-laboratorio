/* Servidor de prueba: simula Google Sheets + Apps Script en el computador para probar la app sin tocar la planilla real.
   Uso: node pruebas/servidor-prueba.js planilla.json [puerto]
   planilla.json = { "Inventario": [[encabezados...], [fila...]], "Préstamos": [...], ... }  (fechas como {"$d": "ISO"}) */
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const archivoPlanilla = process.argv[2];
const PUERTO = Number(process.argv[3] || 8765);
const USUARIO = { correo: 'profe@colegio.cl' };

// ---------- planilla en memoria ----------
const crudo = JSON.parse(fs.readFileSync(archivoPlanilla, 'utf8'));
const revivir = (v) => (v && typeof v === 'object' && v.$d ? new Date(v.$d) : v);
const hojas = {};
function nuevaHoja(nombre, filas) {
  const datos = filas.map((f) => f.map(revivir));
  const ancho = () => Math.max(1, ...datos.map((f) => f.length));
  const h = {
    nombre, datos,
    getDataRange: () => ({ getValues: () => datos.map((f) => { const c = f.slice(); while (c.length < ancho()) c.push(''); return c; }) }),
    getLastRow: () => datos.length,
    appendRow: (f) => { datos.push(f.slice()); return h; },
    setFrozenRows: () => h,
    getRange: (r, c, nr = 1, nc = 1) => {
      const rango = {
        setValues: (vals) => { for (let i = 0; i < nr; i++) { while (datos.length < r + i) datos.push([]); const fila = datos[r + i - 1]; for (let j = 0; j < nc; j++) { while (fila.length < c + j) fila.push(''); fila[c + j - 1] = vals[i][j]; } } return rango; },
        setValue: (v) => rango.setValues([[v]]),
        setNumberFormat: () => rango, setFontWeight: () => rango,
      };
      return rango;
    },
  };
  hojas[nombre] = h;
  return h;
}
Object.keys(crudo).forEach((k) => nuevaHoja(k, crudo[k]));

// ---------- servicios de Apps Script simulados ----------
const props = {};
const dos = (n) => String(n).padStart(2, '0');
const globales = {
  console, Date,
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => hojas[n] || null, insertSheet: (n) => nuevaHoja(n, []) }), getUi: () => ({}) },
  Session: { getScriptTimeZone: () => 'America/Santiago', getActiveUser: () => ({ getEmail: () => USUARIO.correo }) },
  Utilities: {
    formatDate: (d, tz, f) => f.replace('yyyy', d.getFullYear()).replace('yy', String(d.getFullYear()).slice(2)).replace('MM', dos(d.getMonth() + 1))
      .replace('dd', dos(d.getDate())).replace('HH', dos(d.getHours())).replace('mm', dos(d.getMinutes())).replace('ss', dos(d.getSeconds())),
    getUuid: () => crypto.randomUUID(),
    computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s)).digest()).map((b) => (b > 127 ? b - 256 : b)),
    DigestAlgorithm: { SHA_256: 'sha256' },
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; }, getProperties: () => ({ ...props }) }) },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
  ContentService: { createTextOutput: (s) => ({ contenido: s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  HtmlService: { createHtmlOutput: (s) => ({ contenido: s, setTitle() { return this; }, addMetaTag() { return this; } }) },
  ScriptApp: { getService: () => ({ getUrl: () => `http://localhost:${PUERTO}/exec` }) },
};
const ctx = vm.createContext(globales);
const config = `
const ADMINISTRADORES = ['admin@colegio.cl'];
const DOMINIO_COLEGIO = 'colegio.cl';
const PROFESORES_PUEDEN_PRESTAR = true;
const PROFESORES_PUEDEN_SUBIR_FOTOS = true;
const DIAS_PRESTAMO_POR_DEFECTO = 1;
const NOMBRE_COLEGIO = 'Colegio de prueba';
const NOMBRE_APP = 'Inventario';
const URL_APP = 'http://localhost:${PUERTO}/';`;
vm.runInContext(config + '\n' + fs.readFileSync(path.join(RAIZ, 'apps-script/Codigo.gs'), 'utf8') +
  '\nthis.__api = { doGet, doPost, nuevoToken_ };', ctx);
const api = ctx.__api;

// ---------- HTTP ----------
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/exec') {
    if (req.method === 'POST') {
      let cuerpo = '';
      req.on('data', (c) => (cuerpo += c));
      req.on('end', () => {
        const r = api.doPost({ postData: { contents: cuerpo } });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(r.contenido);
      });
      return;
    }
    const r = api.doGet({ parameter: Object.fromEntries(u.searchParams) });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(r.contenido || '');
  }
  // utilidades para las pruebas
  if (u.pathname === '/__token') { USUARIO.correo = u.searchParams.get('correo') || USUARIO.correo; res.writeHead(200); return res.end(api.nuevoToken_(USUARIO.correo)); }
  if (u.pathname === '/__hoja') { const h = hojas[u.searchParams.get('n')]; res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(h ? h.datos : null)); }
  if (u.pathname === '/__usuario') { USUARIO.correo = u.searchParams.get('correo'); res.writeHead(200); return res.end('ok'); }
  // archivos de la app (config.js apunta a este servidor)
  if (u.pathname === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(`window.CONFIG={API_URL:'/exec',LOGIN_URL:'/exec',DOMINIO:'colegio.cl'};`);
  }
  let p = path.join(RAIZ, decodeURIComponent(u.pathname));
  if (u.pathname.endsWith('/')) p = path.join(p, 'index.html');
  if (!p.startsWith(RAIZ) || !fs.existsSync(p)) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'Content-Type': tipos[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(PUERTO, () => console.log('Servidor de prueba en http://localhost:' + PUERTO));
