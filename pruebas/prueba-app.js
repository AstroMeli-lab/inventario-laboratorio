/* Prueba de punta a punta con el servidor de prueba.
   Uso: node pruebas/servidor-prueba.js planilla.json 8765 &  y luego  node pruebas/prueba-app.js [carpeta-capturas] */
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://localhost:8765';
const CAPS = process.argv[2] || '/tmp';
let fallas = 0;
const ok = (c, m) => { console.log((c ? '✔ ' : '✘ ') + m); if (!c) fallas++; };
const hoja = async (n) => (await fetch(BASE + '/__hoja?n=' + encodeURIComponent(n))).json();

(async () => {
  const navegador = await chromium.launch();
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });

  // 1. sin cuenta → pantalla de conexión
  await page.goto(BASE + '/');
  await page.waitForSelector('#v-conectar:not(.oculto)');
  ok(true, 'Muestra pantalla "Conecta tu cuenta"');
  await page.screenshot({ path: path.join(CAPS, '01-conectar.png') });

  // 2. página de vinculación del servidor (cuenta del dominio)
  await page.goto(BASE + '/exec?vincular=1');
  const token = (await page.textContent('.codigo')).trim();
  ok(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/.test(token), 'Servidor entrega código de conexión: ' + token);
  await page.click('a.btn');
  await page.waitForSelector('#v-inventario:not(.oculto) .fila-item', { timeout: 15000 });
  ok(true, '"Volver a la app" conecta la cuenta y carga el inventario');
  ok((await page.locator('#lista .fila-item').count()) === 60, 'Lista muestra los primeros 60 ítems');
  await page.screenshot({ path: path.join(CAPS, '02-inventario.png') });

  // 3. búsqueda
  await page.fill('#buscar', 'probeta');
  await page.waitForTimeout(300);
  const n = await page.locator('#lista .fila-item').count();
  ok(n > 0 && n < 60, 'Búsqueda "probeta" filtra (' + n + ' resultados)');
  const codigo = await page.locator('#lista .fila-item').first().getAttribute('data-codigo');
  await page.fill('#buscar', '');

  // 4. abrir por código manual (escáner)
  await page.click('#btnEscanear');
  await page.waitForSelector('#escaner:not(.oculto)');
  await page.fill('#codigoManual', codigo.toLowerCase());
  await page.click('#btnCodigoManual');
  await page.waitForSelector('#modal:not(.oculto)');
  ok((await page.textContent('#mCuerpo')).includes(codigo), 'Escáner: código escrito abre la ficha de ' + codigo);
  await page.waitForSelector('#hist b');
  ok(true, 'Ficha carga últimos movimientos');

  // 5. préstamo con internet
  await page.click('[data-accion="prestar"]');
  await page.fill('#pProf', 'Ana Pérez');
  await page.fill('#pCurso', '2°B Química');
  await page.click('#bPrestar');
  await page.waitForFunction(() => document.getElementById('estadoTexto').textContent === 'Al día', null, { timeout: 15000 });
  let pre = await hoja('Préstamos');
  ok(pre.length === 2 && pre[1][1] === codigo && pre[1][4] === 'Ana Pérez', 'Préstamo con internet llega a la planilla');
  const idOnline = pre[1][0];

  // 6. sin internet: préstamo + devolución quedan en cola
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.click('nav button[data-vista="prestamos"]');
  await page.click('[data-prestamo="' + idOnline + '"]');
  await page.fill('#dObs', 'todo bien');
  await page.click('#bDev');
  await page.click('nav button[data-vista="inventario"]');
  await page.fill('#buscar', 'vaso');
  await page.waitForTimeout(300);
  const cod2 = await page.locator('#lista .fila-item').first().getAttribute('data-codigo');
  await page.locator('#lista .fila-item').first().click();
  await page.click('[data-accion="prestar"]');
  await page.fill('#pCant', '1');
  await page.click('#bPrestar');
  await page.waitForTimeout(500);
  const txt = await page.textContent('#estadoTexto');
  ok(/Sin internet \(2\)/.test(txt), 'Sin internet: estado dice "' + txt + '"');
  await page.screenshot({ path: path.join(CAPS, '03-sin-internet.png') });
  ok((await hoja('Préstamos')).length === 2, 'Sin internet: la planilla aún no cambia');

  // 7. recargar sin internet: la app abre desde el teléfono con la cola intacta
  await page.reload();
  await page.waitForSelector('#v-inventario:not(.oculto) .fila-item', { timeout: 15000 });
  ok(/\(2\)/.test(await page.textContent('#estadoTexto')), 'Recargar sin internet: abre igual y conserva los 2 cambios');

  // 8. vuelve internet → se sincroniza
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.getElementById('estadoTexto').textContent === 'Al día', null, { timeout: 15000 });
  pre = await hoja('Préstamos');
  ok(pre[1][10] === 'Devuelto' && pre.length === 3 && pre[2][1] === cod2 && pre[2][10] === 'Prestado', 'Con internet: devolución y préstamo offline subidos a la planilla');

  // 9. foto
  await page.click('nav button[data-vista="inventario"]');
  await page.fill('#buscar', '');
  await page.waitForTimeout(300);
  await page.locator('#lista .fila-item').first().click();
  const codFoto = await page.locator('#lista .fila-item').first().getAttribute('data-codigo');
  const [selector] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-accion="foto"]')]);
  await selector.setFiles(path.join(__dirname, '..', 'icons', 'icono-512.png'));
  await page.waitForSelector('#bUsar');
  await page.click('#bUsar');
  await page.waitForFunction(() => document.getElementById('estadoTexto').textContent === 'Al día', null, { timeout: 15000 });
  const fotos = await hoja('Fotos');
  ok(fotos && fotos.length === 2 && fotos[1][0] === codFoto && String(fotos[1][1]).startsWith('data:image/jpeg') && fotos[1][1].length < 45000, 'Foto guardada en la planilla (' + (fotos && fotos[1] ? fotos[1][1].length : 0) + ' caracteres)');
  await page.screenshot({ path: path.join(CAPS, '04-ficha-foto.png') });
  await page.click('#mCerrar');
  ok((await page.locator('#lista img.mini').count()) === 1, 'Miniatura aparece en la lista');

  // 10. otro teléfono descarga la foto
  const ctx2 = await navegador.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  const t2 = await (await fetch(BASE + '/__token?correo=otro@colegio.cl')).text();
  await p2.goto(BASE + '/#conectar=' + t2);
  await p2.waitForSelector('#lista img.mini', { timeout: 15000 });
  ok(true, 'Otro teléfono descarga la foto');
  await ctx2.close();

  // 11. etiquetas
  await page.click('nav button[data-vista="etiquetas"]');
  await page.selectOption('#eCategoria', { index: 1 });
  await page.waitForTimeout(400);
  ok((await page.locator('.etiqueta svg').count()) > 0, 'Etiquetas QR se generan');

  // 12. código inválido → reconectar
  await page.evaluate(() => localStorage.setItem('inv-token', 'AAAA-AAAA-AAAA-AAAA'));
  await page.goto(BASE + '/');
  await page.waitForSelector('#v-conectar:not(.oculto)', { timeout: 15000 });
  ok(true, 'Código inválido vuelve a pedir conexión');

  // 13. pegar el código a mano + admin + QR de URL
  const t3 = await (await fetch(BASE + '/__token?correo=admin@colegio.cl')).text();
  await page.click('.pegar summary');
  await page.fill('#codigoConexion', t3.toLowerCase().replace(/-/g, ' '));
  await page.click('#btnUsarCodigo');
  await page.waitForSelector('#v-inventario:not(.oculto) .fila-item', { timeout: 15000 });
  ok(!(await page.locator('#btnNuevo').isHidden()), 'Pegar código conecta; administrador ve "+ Agregar ítem"');
  await page.goto(BASE + '/?codigo=' + codigo);
  await page.waitForSelector('#modal:not(.oculto)', { timeout: 15000 });
  ok((await page.textContent('#mCuerpo')).includes(codigo), 'Enlace ?codigo= (QR impreso) abre la ficha');
  ok(!(await page.locator('[data-accion="editar"]').isHidden()), 'Administrador ve "Editar"');

  // 14. alta de ítem (admin, con internet)
  await page.click('#mCerrar');
  await page.click('#btnNuevo');
  await page.fill('#fNombre', 'Ítem de prueba');
  await page.selectOption('#fCat', { index: 1 });
  await page.fill('#fCant', '3');
  await page.click('#bGuardar');
  await page.waitForFunction(() => /Ítem de prueba/.test(document.getElementById('mTitulo').textContent), null, { timeout: 15000 });
  ok(true, 'Administrador agrega ítem nuevo y se abre su ficha');

  // 14b. administrador crea código para un profesor sin correo del colegio
  await page.click('#mCerrar');
  await page.click('nav button[data-vista="cuenta"]');
  await page.fill('#cPara', 'Juan Soto');
  await page.click('#bCrearCodigo');
  await page.waitForSelector('.qr-grande svg', { timeout: 15000 });
  const codJuan = (await page.textContent('#mCuerpo')).match(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/)[0];
  await page.screenshot({ path: path.join(CAPS, '07-codigo-profesor.png') });
  const ctx3 = await navegador.newContext({ viewport: { width: 390, height: 844 } });
  const p3 = await ctx3.newPage();
  await p3.goto(BASE + '/#conectar=' + codJuan);
  await p3.waitForSelector('#lista .fila-item', { timeout: 15000 });
  await p3.click('nav button[data-vista="cuenta"]');
  ok((await p3.textContent('#cuentaInfo')).includes('Juan Soto') && (await p3.locator('#bCrearCodigo').count()) === 0, 'Profesor conectado con código del administrador (sin opciones de admin)');
  await ctx3.close();
  await page.click('#mCerrar');
  await page.click('nav button[data-vista="inventario"]');

  // 15. vista escritorio
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.screenshot({ path: path.join(CAPS, '05-escritorio.png') });

  ok(errores.length === 0, 'Sin errores de JavaScript' + (errores.length ? ': ' + errores.join(' | ') : ''));
  await navegador.close();
  console.log(fallas ? fallas + ' prueba(s) fallaron' : 'Todas las pruebas pasaron');
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
