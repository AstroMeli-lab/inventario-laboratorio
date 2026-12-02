/* Inventario Laboratorio de Ciencias · app instalable
   Funciona sin internet: guarda una copia del inventario en el teléfono y anota los cambios
   en una "cola". Cuando vuelve la conexión, los sube a la planilla. */

var CFG = window.CONFIG || {};
var BASE = null;      // últimos datos recibidos de la planilla
var D = null;         // BASE + cambios pendientes aplicados (lo que se ve en pantalla)
var COLA = [];        // cambios pendientes [{id, tipo, datos, creado, estado, error, desc}]
var FOTOS = {};       // { codigo: dataURL }
var FOTOS_VER = {};   // { codigo: versión }
var RESULTADOS = {};  // { idCambio: resultado del servidor }
var TOKEN = '';
var VISTA = 'inventario';
var LIMITE = 60;
var SINCRONIZANDO = false;
var RED_OK = navigator.onLine;
var ULTIMA_SYNC = null;
var INSTALAR = null;

// ============================================================
//  utilidades
// ============================================================
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function claseEstado(e) { return 'e-' + String(e || '').split(' ')[0]; }
function normal(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function dos(n) { return ('0' + n).slice(-2); }
function isoLocal(d) { return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); }
function hoyMas(dias) { var d = new Date(); d.setDate(d.getDate() + Number(dias || 0)); return isoLocal(d); }
function aDMY(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : String(iso || ''); }
function fechaHora(d) { d = d instanceof Date ? d : new Date(d); return dos(d.getDate()) + '-' + dos(d.getMonth() + 1) + '-' + d.getFullYear() + ' ' + dos(d.getHours()) + ':' + dos(d.getMinutes()); }
function copia(o) { return JSON.parse(JSON.stringify(o)); }
function guardarLS(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
function leerLS(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function nuevoId(pref) {
  var d = new Date();
  return pref + String(d.getFullYear()).slice(2) + dos(d.getMonth() + 1) + dos(d.getDate()) + dos(d.getHours()) + dos(d.getMinutes()) + dos(d.getSeconds()) +
    Math.random().toString(36).slice(2, 5).toUpperCase();
}
function aviso(msg, error) {
  var a = document.createElement('div'); a.className = 'aviso' + (error ? ' error' : ''); a.textContent = msg; a.setAttribute('role', 'status');
  document.body.appendChild(a); setTimeout(function () { a.remove(); }, error ? 6500 : 3500);
}
function urlApp() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function urlItem(codigo) { return urlApp() + '?codigo=' + encodeURIComponent(codigo); }
function buscarItem(c) { return D && D.items.filter(function (i) { return i.codigo === c; })[0]; }
function esAtrasado(p) { return !!p.devolucionISO && p.devolucionISO < isoLocal(new Date()); }

// ============================================================
//  servidor
// ============================================================
function api(accion, extra) {
  if (!CFG.API_URL) return Promise.reject(Object.assign(new Error('Falta configurar la dirección del servidor (js/config.js).'), { config: true }));
  var cuerpo = Object.assign({ accion: accion, token: TOKEN }, extra || {});
  var ctrl = window.AbortController ? new AbortController() : null;
  var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 45000);
  return fetch(CFG.API_URL, {
    method: 'POST', body: JSON.stringify(cuerpo), redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctrl ? ctrl.signal : undefined,
  }).then(function (r) { return r.json(); }, function (e) {
    var err = new Error('Sin conexión con el servidor.'); err.red = true; throw err;
  }).then(function (r) {
    clearTimeout(t);
    RED_OK = true;
    if (!r.ok) { var err = new Error(r.error || 'Error del servidor.'); err.reconectar = !!r.reconectar; throw err; }
    return r.datos;
  }, function (e) {
    clearTimeout(t);
    if (!e.reconectar && !e.config) { RED_OK = false; e.red = true; }
    throw e;
  });
}

// ============================================================
//  cambios locales (se aplican en pantalla antes de subirlos)
// ============================================================
function recalcularItem(it) {
  it.disponibles = it.cantidad === null ? null : Math.max(it.cantidad - it.prestados, 0);
}

function aplicarLocal(d, op) {
  var x = op.datos, it;
  if (op.tipo === 'prestar') {
    it = d.items.filter(function (i) { return i.codigo === x.codigo; })[0];
    if (!it || d.prestamos.some(function (p) { return p.id === x.id; })) return;
    d.prestamos.push({
      id: x.id, codigo: it.codigo, item: it.nombre + (it.presentacion ? ' (' + it.presentacion + ')' : ''),
      cantidad: Number(x.cantidad), profesor: x.profesor, correo: d.usuario, curso: x.curso || '',
      fecha: fechaHora(x.fecha || op.creado), devolucion: aDMY(x.devolucion), devolucionISO: x.devolucion || '', pendiente: true,
    });
    it.prestados += Number(x.cantidad); recalcularItem(it); it.pendiente = true;
  } else if (op.tipo === 'devolver') {
    var i = -1;
    d.prestamos.forEach(function (p, j) { if (p.id === x.id) i = j; });
    if (i === -1) return;
    var p = d.prestamos.splice(i, 1)[0];
    it = d.items.filter(function (k) { return k.codigo === p.codigo; })[0];
    if (!it) return;
    it.prestados = Math.max(it.prestados - p.cantidad, 0);
    var dan = Math.min(Number(x.danadas) || 0, p.cantidad);
    if (dan > 0 && it.cantidad !== null) { it.cantidad = Math.max(it.cantidad - dan, 0); if (it.cantidad === 0) it.estado = 'Agotado'; }
    recalcularItem(it); it.pendiente = true;
  } else if (op.tipo === 'guardarItem' && x.codigo) {
    it = d.items.filter(function (k) { return k.codigo === x.codigo; })[0];
    if (!it) return;
    var cant = x.cantidad === '' || x.cantidad == null ? null : Number(x.cantidad);
    it.nombre = x.nombre; it.presentacion = x.presentacion || ''; it.categoria = x.categoria;
    it.cantidad = cant; it.ubicacion = x.ubicacion || ''; it.observaciones = x.observaciones || '';
    it.estado = x.estado || (cant === null ? 'Por contar' : (cant === 0 ? 'Agotado' : 'Disponible'));
    it.modificado = fechaHora(op.creado).slice(0, 10); it.modificadoPor = d.usuario;
    recalcularItem(it); it.pendiente = true;
  } else if (op.tipo === 'baja') {
    it = d.items.filter(function (k) { return k.codigo === x.codigo; })[0];
    if (it) { it.estado = 'Dado de baja'; it.pendiente = true; }
  }
}

function recalcular() {
  if (!BASE) return;
  D = copia(BASE);
  COLA.forEach(function (op) { if (op.estado !== 'error') aplicarLocal(D, op); });
  pintar();
}

function guardarCola() { return Almacen.guardar('cola', COLA); }

function encolar(tipo, datos, desc) {
  var op = { id: nuevoId('C'), tipo: tipo, datos: datos, creado: new Date().toISOString(), estado: 'pendiente', desc: desc };
  COLA.push(op);
  guardarCola();
  recalcular();
  sincronizar();
  return op;
}

// ============================================================
//  sincronización
// ============================================================
var SYNC_ACTUAL = null, SYNC_SIGUIENTE = null;
function sincronizar() {
  if (!TOKEN) return Promise.resolve();
  if (!navigator.onLine) { RED_OK = false; pintarEstado(); return SYNC_ACTUAL || Promise.resolve(); }
  // si ya hay una sincronización en curso, se agenda otra a continuación (una sola)
  if (SYNC_ACTUAL) {
    if (!SYNC_SIGUIENTE) SYNC_SIGUIENTE = SYNC_ACTUAL.then(function () { SYNC_SIGUIENTE = null; return sincronizar(); });
    return SYNC_SIGUIENTE;
  }
  SINCRONIZANDO = true; pintarEstado();
  SYNC_ACTUAL = subirCola()
    .then(function () { return api('datos'); })
    .then(function (datos) {
      BASE = datos; ULTIMA_SYNC = new Date();
      Almacen.guardar('base', BASE); guardarLS('inv-ultima', ULTIMA_SYNC.toISOString());
      prepararSelects();
      recalcular();
      return bajarFotos(datos.fotos || {});
    })
    .catch(function (e) {
      if (e.reconectar) { desconectar(true); aviso(e.message, true); return; }
      if (!e.red) aviso(e.message, true);
    })
    .then(function () { SINCRONIZANDO = false; SYNC_ACTUAL = null; pintarEstado(); });
  return SYNC_ACTUAL;
}

function subirCola() {
  var pend = COLA.filter(function (o) { return o.estado !== 'error'; });
  if (!pend.length) return Promise.resolve();
  var lote = [], tam = 0;
  for (var i = 0; i < pend.length && lote.length < 20; i++) {
    var s = JSON.stringify(pend[i].datos).length;
    if (lote.length && tam + s > 400000) break;
    lote.push(pend[i]); tam += s;
  }
  return api('sincronizar', { ops: lote.map(function (o) { return { id: o.id, tipo: o.tipo, datos: o.datos }; }) })
    .then(function (res) {
      var problemas = 0;
      res.forEach(function (r) {
        var op = COLA.filter(function (o) { return o.id === r.id; })[0];
        if (!op) return;
        if (r.ok) { RESULTADOS[r.id] = r.resultado; COLA.splice(COLA.indexOf(op), 1); }
        else { op.estado = 'error'; op.error = r.error; problemas++; }
      });
      return guardarCola().then(function () {
        if (problemas) aviso(problemas === 1 ? 'Un cambio no se pudo guardar. Toca el estado (arriba) para verlo.' : problemas + ' cambios no se pudieron guardar. Toca el estado (arriba) para verlos.', true);
        if (lote.length < pend.length) return subirCola();
      });
    });
}

function bajarFotos(versiones) {
  var conCambio = {};
  COLA.forEach(function (o) { if (o.tipo === 'foto') conCambio[o.datos.codigo] = true; });
  // fotos borradas en el servidor
  Object.keys(FOTOS).forEach(function (c) {
    if (!(c in versiones) && !conCambio[c]) { delete FOTOS[c]; delete FOTOS_VER[c]; Almacen.borrar('foto:' + c); }
  });
  var faltan = Object.keys(versiones).filter(function (c) { return !conCambio[c] && String(FOTOS_VER[c]) !== String(versiones[c]); });
  if (!faltan.length) return Almacen.guardar('fotosVer', FOTOS_VER);
  function siguiente() {
    var parte = faltan.splice(0, 30);
    if (!parte.length) return Almacen.guardar('fotosVer', FOTOS_VER).then(pintar);
    return api('fotos', { codigos: parte }).then(function (f) {
      var g = [];
      parte.forEach(function (c) {
        if (f[c]) { FOTOS[c] = f[c]; FOTOS_VER[c] = versiones[c]; g.push(Almacen.guardar('foto:' + c, f[c])); }
      });
      return Promise.all(g).then(siguiente);
    });
  }
  return siguiente();
}

function pintarEstado() {
  var b = $('estadoSync'), txt;
  var pend = COLA.filter(function (o) { return o.estado !== 'error'; }).length;
  var err = COLA.length - pend;
  var offline = !navigator.onLine || !RED_OK;
  b.className = 'sync';
  if (!TOKEN) { txt = navigator.onLine ? 'Sin conectar' : 'Sin internet'; b.classList.add('offline'); }
  else if (SINCRONIZANDO) { txt = 'Sincronizando…'; b.classList.add('trabajando'); }
  else if (err) { txt = err + (err === 1 ? ' con problema' : ' con problemas'); b.classList.add('error'); }
  else if (pend) { txt = offline ? 'Sin internet (' + pend + ')' : pend + ' por subir'; b.classList.add('pendiente'); }
  else if (offline) { txt = 'Sin internet'; b.classList.add('offline'); }
  else txt = 'Al día';
  $('estadoTexto').textContent = txt;
  b.title = txt;
}

function verEstado() {
  var html = '';
  var ult = ULTIMA_SYNC || (leerLS('inv-ultima') ? new Date(leerLS('inv-ultima')) : null);
  html += '<p>' + (navigator.onLine && RED_OK ? 'Hay conexión.' : '<b>No hay conexión.</b> Puedes seguir usando la app: los cambios se guardan en este teléfono y se suben solos cuando vuelva internet.') + '</p>';
  html += '<p class="sub">Última actualización desde la planilla: ' + (ult ? esc(fechaHora(ult)) : 'nunca') + '</p>';
  if (!COLA.length) html += '<p>✅ No hay cambios pendientes.</p>';
  else {
    html += '<h3 style="font-size:15px;margin:14px 0 8px">Cambios en este teléfono</h3>';
    html += COLA.map(function (o) {
      return '<div class="op' + (o.estado === 'error' ? ' error' : '') + '"><b>' + esc(o.desc) + '</b><div class="sub">' + esc(fechaHora(o.creado)) + ' · ' +
        (o.estado === 'error' ? '<span style="color:var(--rojo)">No se pudo guardar: ' + esc(o.error) + '</span>' : 'Esperando para subir') + '</div>' +
        (o.estado === 'error' ? '<div class="acciones"><button class="btn rojo" type="button" data-descartar="' + esc(o.id) + '">Descartar</button><button class="btn claro" type="button" data-reintentar="' + esc(o.id) + '">Reintentar</button></div>' : '') +
        '</div>';
    }).join('');
  }
  html += '<div class="acciones"><button class="btn" type="button" id="bSyncAhora">Sincronizar ahora</button></div>';
  abrirModal('Estado de sincronización', html);
  $('mCuerpo').onclick = function (e) {
    var t = e.target, id;
    if ((id = t.getAttribute('data-descartar'))) {
      COLA = COLA.filter(function (o) { return o.id !== id; }); guardarCola(); recalcular(); verEstado();
    } else if ((id = t.getAttribute('data-reintentar'))) {
      COLA.forEach(function (o) { if (o.id === id) { o.estado = 'pendiente'; o.error = ''; } }); guardarCola(); recalcular();
      sincronizar().then(verEstado);
    } else if (t.id === 'bSyncAhora') {
      t.disabled = true; t.textContent = 'Sincronizando…';
      sincronizar().then(function () { verEstado(); aviso(navigator.onLine && RED_OK ? 'Sincronizado' : 'Sin conexión: se intentará de nuevo más tarde', !(navigator.onLine && RED_OK)); });
    }
  };
}

// ============================================================
//  pintar pantallas
// ============================================================
function llenarSelect(sel, lista, primero) {
  var actual = sel.value;
  sel.innerHTML = '<option value="">' + esc(primero) + '</option>' + lista.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
  sel.value = actual;
}
function prepararSelects() {
  if (!BASE) return;
  llenarSelect($('fCategoria'), BASE.categorias, 'Todas las categorías');
  llenarSelect($('eCategoria'), BASE.categorias, 'Todas las categorías');
  llenarSelect($('fEstado'), BASE.estados, 'Todos los estados');
  llenarSelect($('eUbicacion'), BASE.ubicaciones, 'Todas las ubicaciones');
}

function mostrar(v) {
  VISTA = v;
  document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('activo', b.dataset.vista === v); });
  ['conectar', 'inventario', 'prestamos', 'etiquetas', 'cuenta'].forEach(function (x) { $('v-' + x).classList.toggle('oculto', x !== v); });
  $('nav').classList.toggle('oculto', v === 'conectar');
  $('btnEscanear').classList.toggle('oculto', v === 'conectar' || v === 'etiquetas');
  pintar();
  window.scrollTo(0, 0);
}

function pintar() {
  pintarEstado();
  if (!D) return;
  $('cargando').classList.add('oculto');
  var atrasados = D.prestamos.filter(esAtrasado).length;
  $('numPrestamos').textContent = D.prestamos.length;
  $('numPrestamos').classList.toggle('rojo', atrasados > 0);
  $('btnNuevo').classList.toggle('oculto', !D.admin);
  if (VISTA === 'inventario') pintarInventario();
  if (VISTA === 'prestamos') pintarPrestamos();
  if (VISTA === 'etiquetas') pintarEtiquetas();
  if (VISTA === 'cuenta') pintarCuenta();
}

function filtrar(texto, cat, est, ubi) {
  var t = normal(texto);
  return D.items.filter(function (i) {
    if (cat && i.categoria !== cat) return false;
    if (est && i.estado !== est) return false;
    if (!est && i.estado === 'Dado de baja') return false;
    if (ubi && i.ubicacion !== ubi) return false;
    if (t && normal([i.codigo, i.nombre, i.presentacion, i.ubicacion, i.observaciones, i.categoria].join(' ')).indexOf(t) === -1) return false;
    return true;
  });
}

function miniatura(i) {
  return FOTOS[i.codigo]
    ? '<img class="mini" src="' + FOTOS[i.codigo] + '" alt="" loading="lazy">'
    : '<span class="mini vacia" aria-hidden="true">' + esc(i.codigo.split('-')[0]) + '</span>';
}

function pintarInventario() {
  var activos = D.items.filter(function (i) { return i.estado !== 'Dado de baja'; });
  var cuenta = function (e) { return activos.filter(function (i) { return i.estado === e; }).length; };
  var atrasados = D.prestamos.filter(esAtrasado).length;
  $('resumen').innerHTML =
    '<div class="tarjeta-num"><b>' + activos.length + '</b><span>ítems</span></div>' +
    '<div class="tarjeta-num am"><b>' + D.prestamos.length + '</b><span>préstamos activos</span></div>' +
    (atrasados ? '<div class="tarjeta-num ro"><b>' + atrasados + '</b><span>atrasados</span></div>' : '<div class="tarjeta-num"><b>' + cuenta('Agotado') + '</b><span>agotados</span></div>') +
    '<div class="tarjeta-num am"><b>' + Object.keys(FOTOS).length + '</b><span>con foto</span></div>';
  var lista = filtrar($('buscar').value, $('fCategoria').value, $('fEstado').value);
  var visibles = lista.slice(0, LIMITE);
  $('lista').innerHTML = visibles.length ? visibles.map(function (i) {
    return '<button type="button" class="fila-item" data-codigo="' + esc(i.codigo) + '">' + miniatura(i) +
      '<span class="info"><span class="nombre">' + esc(i.nombre) + (i.presentacion ? ' <span class="sub">· ' + esc(i.presentacion) + '</span>' : '') + '</span>' +
      '<span class="meta"><span class="cod">' + esc(i.codigo) + '</span>' + (i.ubicacion ? '<span>' + esc(i.ubicacion) + '</span>' : '') +
      '<span class="estado ' + claseEstado(i.estado) + '">' + esc(i.estado) + '</span>' +
      (i.prestados ? '<span class="estado e-Prestado">' + i.prestados + ' prestado(s)</span>' : '') +
      (i.pendiente ? '<span class="estado e-Pend">por subir</span>' : '') + '</span></span>' +
      '<span class="disp"><b>' + (i.disponibles === null ? '—' : i.disponibles) + '</b><span>disponibles</span></span></button>';
  }).join('') : '<div class="vacio">No se encontraron ítems.</div>';
  $('masItems').classList.toggle('oculto', lista.length <= LIMITE);
  $('btnMas').textContent = 'Ver más (' + (lista.length - LIMITE) + ' restantes)';
}

function pintarPrestamos() {
  var lista = D.prestamos.slice().sort(function (a, b) {
    var x = esAtrasado(a), y = esAtrasado(b);
    if (x !== y) return x ? -1 : 1;
    return String(a.devolucionISO).localeCompare(String(b.devolucionISO));
  });
  $('listaPrestamos').innerHTML = lista.length ? lista.map(function (p) {
    var atr = esAtrasado(p), it = buscarItem(p.codigo) || { codigo: p.codigo };
    return '<button type="button" class="fila-item' + (atr ? ' atrasado' : '') + '" data-prestamo="' + esc(p.id) + '">' + miniatura(it) +
      '<span class="info"><span class="nombre">' + esc(p.item) + '</span>' +
      '<span class="meta"><span><b>' + p.cantidad + ' u.</b> · ' + esc(p.profesor) + '</span>' + (p.curso ? '<span>' + esc(p.curso) + '</span>' : '') + '</span>' +
      '<span class="meta"><span>Desde ' + esc(p.fecha) + '</span><span>Devolver: <b>' + esc(p.devolucion || '—') + '</b></span>' +
      (atr ? '<span class="estado e-Atrasado">Atrasado</span>' : '') + (p.pendiente ? '<span class="estado e-Pend">por subir</span>' : '') + '</span></span>' +
      (D.puedePrestar ? '<span class="btn claro">Devolver</span>' : '') + '</button>';
  }).join('') : '<div class="vacio">No hay préstamos activos. 👍</div>';
}

function svgQR(texto) {
  try { var q = qrcode(0, 'M'); q.addData(texto); q.make(); return q.createSvgTag({ cellSize: 2, margin: 0, scalable: true }); }
  catch (e) { return ''; }
}

function pintarEtiquetas() {
  var lista = filtrar($('eBuscar').value, $('eCategoria').value, '', $('eUbicacion').value);
  $('eInfo').textContent = lista.length + ' etiqueta(s). Al escanear el QR (con esta app o con la cámara del teléfono) se abre la ficha del ítem. Imprima en papel adhesivo.';
  if (lista.length > 400) { $('etiquetas').innerHTML = '<p class="sub">Son muchas: filtre por categoría o ubicación.</p>'; return; }
  $('etiquetas').innerHTML = lista.map(function (i) {
    return '<div class="etiqueta"><div class="qr">' + svgQR(urlItem(i.codigo)) + '</div><div class="t"><b>' + esc(i.codigo) + '</b>' + esc(i.nombre) +
      (i.presentacion ? ' · ' + esc(i.presentacion) : '') + (i.ubicacion ? '<br><span class="sub">' + esc(i.ubicacion) + '</span>' : '') +
      '<div class="colegio">Lab. Ciencias · C. Concepción Linares</div></div></div>';
  }).join('');
}

function esIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function instalada() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }

function pintarCuenta() {
  var ult = ULTIMA_SYNC || (leerLS('inv-ultima') ? new Date(leerLS('inv-ultima')) : null);
  var inst = '';
  if (!instalada()) {
    if (INSTALAR) inst = '<p><button class="btn amarillo" type="button" id="bInstalar">Instalar la app en este teléfono</button></p>';
    else if (esIOS()) inst = '<p><b>Instalar en iPhone:</b> en Safari toca <b>Compartir</b> (cuadrado con flecha) y luego <b>Agregar a inicio</b>.</p>';
    else inst = '<p><b>Instalar:</b> en Chrome toca los tres puntos ⋮ y luego <b>Instalar app</b> o <b>Agregar a la pantalla principal</b>.</p>';
  }
  $('cuentaInfo').innerHTML =
    '<h2>Mi cuenta</h2><p>' + esc(D.usuario) + (D.admin ? ' <span class="estado e-Pend">ADMINISTRADOR</span>' : '') + '</p>' +
    '<p class="sub">Última actualización: ' + (ult ? esc(fechaHora(ult)) : '—') + ' · ' + D.items.length + ' ítems y ' + Object.keys(FOTOS).length + ' fotos guardados en este dispositivo para usar sin internet.</p>' +
    inst +
    '<div class="acciones" style="justify-content:flex-start"><button class="btn claro" type="button" id="bEstado">Ver sincronización</button><button class="btn rojo" type="button" id="bSalir">Desconectar este dispositivo</button></div>' +
    (D.admin ? '<hr style="border:0;border-top:1px solid var(--borde);margin:20px 0">' +
      '<h2 style="font-size:17px">Conectar a un profesor sin correo del colegio</h2>' +
      '<p class="sub">Para quien no tiene la cuenta del colegio en su teléfono. Se crea un código personal: sus préstamos quedarán con el nombre que escribas.</p>' +
      '<div class="fila"><input id="cPara" placeholder="Nombre o correo del profesor(a)"><button class="btn amarillo" type="button" id="bCrearCodigo">Crear código</button></div>' : '');
  $('bEstado').onclick = verEstado;
  if ($('bCrearCodigo')) $('bCrearCodigo').onclick = function () {
    var para = $('cPara').value.trim(), b = this;
    if (para.length < 3) { aviso('Escriba el nombre o correo del profesor(a).', true); return; }
    if (!navigator.onLine) { aviso('Para crear un código se necesita internet.', true); return; }
    b.disabled = true;
    api('crearCodigo', { para: para }).then(function (codigo) {
      b.disabled = false; $('cPara').value = '';
      abrirModal('Código para ' + para,
        '<p>Pídele que <b>escanee este QR con la cámara de su teléfono</b>. La app se abrirá ya conectada.</p>' +
        '<div class="centro"><div style="width:220px;margin:0 auto" class="qr-grande">' + svgQR(urlApp() + '#conectar=' + codigo) + '</div>' +
        '<p style="font-family:ui-monospace,Consolas,monospace;font-size:24px;letter-spacing:2px;margin:12px 0 4px"><b>' + esc(codigo) + '</b></p></div>' +
        '<p class="sub">Si ya tiene la app instalada (por ejemplo en iPhone), puede escribir este código en la app, en "¿Te mostró un código? Pégalo aquí". No compartas el código con otras personas: sirve para registrar cambios a nombre de ' + esc(para) + '.</p>' +
        '<div class="acciones"><button class="btn" type="button" id="bListo">Listo</button></div>');
      $('bListo').onclick = cerrarModal;
    }, function (e) { b.disabled = false; aviso(e.red ? 'Sin conexión con el servidor.' : e.message, true); });
  };
  $('bSalir').onclick = function () {
    var pend = COLA.length;
    if (pend && !confirm('Hay ' + pend + ' cambio(s) sin subir que se perderán. ¿Desconectar igual?')) return;
    if (!pend && !confirm('¿Desconectar tu cuenta de este dispositivo?')) return;
    desconectar(false);
  };
  if ($('bInstalar')) $('bInstalar').onclick = function () { INSTALAR.prompt(); INSTALAR.userChoice.then(function () { INSTALAR = null; pintarCuenta(); }); };
}

// ============================================================
//  ficha y formularios
// ============================================================
function abrirModal(t, html) { $('mTitulo').textContent = t; $('mCuerpo').innerHTML = html; $('mCuerpo').onclick = null; $('modal').classList.remove('oculto'); }
function cerrarModal() { $('modal').classList.add('oculto'); }

function opciones(lista, actual, vacio) {
  return (vacio ? '<option value="">' + esc(vacio) + '</option>' : '') + lista.map(function (v) { return '<option' + (v === actual ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
}

function verItem(codigo) {
  var i = buscarItem(codigo); if (!i) { aviso('No se encontró el ítem ' + codigo, true); return false; }
  var dato = function (t, v) { return '<div class="dato"><b>' + t + '</b>' + (v === '' || v == null ? '—' : v) + '</div>'; };
  var foto = FOTOS[i.codigo]
    ? '<img class="foto-grande" src="' + FOTOS[i.codigo] + '" alt="Foto de ' + esc(i.nombre) + '">'
    : (D.puedeFotos ? '<button type="button" class="sin-foto" data-accion="foto">📷 Agregar una foto para reconocerlo</button>' : '');
  var puedePrestar = D.puedePrestar && i.estado !== 'Dado de baja' && (i.disponibles === null || i.disponibles > 0);
  var html = foto +
    '<div class="grid datos">' +
      dato('Código', '<span class="cod">' + esc(i.codigo) + '</span>') + dato('Categoría', esc(i.categoria)) +
      dato('Presentación', esc(i.presentacion)) + dato('Ubicación', esc(i.ubicacion)) +
      dato('Cantidad total', i.cantidad === null ? 'Por contar' : i.cantidad) +
      dato('Disponibles ahora', i.disponibles === null ? '—' : '<b style="font-size:20px;color:var(--azul)">' + i.disponibles + '</b>' + (i.prestados ? ' <span class="sub">(' + i.prestados + ' prestado/s)</span>' : '')) +
      '<div class="full">' + dato('Estado', '<span class="estado ' + claseEstado(i.estado) + '">' + esc(i.estado) + '</span>' + (i.pendiente ? ' <span class="estado e-Pend">cambios por subir</span>' : '')) + '</div>' +
      (i.observaciones ? '<div class="full">' + dato('Observaciones', esc(i.observaciones)) + '</div>' : '') +
      '<div class="full sub">Última modificación: ' + esc(i.modificado || '—') + (i.modificadoPor ? ' por ' + esc(i.modificadoPor) : '') + '</div>' +
    '</div>' +
    '<div class="acciones">' +
      (D.admin ? '<button class="btn rojo" type="button" data-accion="baja">Dar de baja</button><button class="btn claro" type="button" data-accion="editar">Editar</button>' : '') +
      (D.puedeFotos && FOTOS[i.codigo] ? '<button class="btn claro" type="button" data-accion="foto">📷 Cambiar foto</button>' : '') +
      (puedePrestar ? '<button class="btn amarillo" type="button" data-accion="prestar">Prestar</button>' : '') +
    '</div>' +
    '<div class="hist" id="hist"><span class="sub">Cargando últimos movimientos…</span></div>';
  abrirModal(i.nombre, html);
  $('mCuerpo').onclick = function (e) {
    var b = e.target.closest('[data-accion]'); if (!b) return;
    var a = b.getAttribute('data-accion');
    if (a === 'prestar') formPrestamo(codigo);
    if (a === 'editar') formItem(codigo);
    if (a === 'baja') formBaja(codigo);
    if (a === 'foto') tomarFoto(codigo);
  };
  if (!navigator.onLine) { $('hist').innerHTML = '<span class="sub">Los últimos movimientos se ven cuando hay internet.</span>'; return true; }
  api('historial', { codigo: codigo }).then(function (h) {
    if (!$('hist') || $('mTitulo').textContent !== i.nombre) return;
    $('hist').innerHTML = '<b>Últimos movimientos</b>' + (h.length ? h.map(function (x) {
      return '<div><span class="sub">' + esc(x.fecha) + '</span> · <b>' + esc(x.accion) + '</b> · ' + esc(x.detalle) + ' <span class="sub">(' + esc(x.usuario) + ')</span></div>';
    }).join('') : '<div class="sub">Sin movimientos registrados.</div>');
  }, function () { if ($('hist')) $('hist').innerHTML = '<span class="sub">Los últimos movimientos se ven cuando hay internet.</span>'; });
  return true;
}

function formItem(codigo) {
  var i = codigo ? buscarItem(codigo) : { codigo: '', nombre: '', presentacion: '', categoria: '', cantidad: '', ubicacion: '', estado: '', observaciones: '' };
  if (!codigo && !navigator.onLine) { aviso('Para agregar un ítem nuevo se necesita internet (el código se crea en la planilla).', true); return; }
  var html = '<div class="grid">' +
    '<div class="full"><label for="fNombre">Nombre *</label><input id="fNombre" value="' + esc(i.nombre) + '" placeholder="Ej: Vaso de precipitado"></div>' +
    '<div><label for="fPres">Presentación / medida</label><input id="fPres" value="' + esc(i.presentacion) + '" placeholder="Ej: 250 ml, caja 100 u"></div>' +
    '<div><label for="fCant">Cantidad (unidades)</label><input id="fCant" type="number" inputmode="numeric" min="0" value="' + (i.cantidad === null ? '' : esc(i.cantidad)) + '" placeholder="Vacío = por contar"></div>' +
    '<div><label for="fCat">Categoría *</label><select id="fCat">' + opciones(D.categorias, i.categoria, 'Elegir…') + '</select></div>' +
    '<div><label for="fEst">Estado</label><select id="fEst">' + opciones(D.estados, i.estado, 'Automático') + '</select></div>' +
    '<div class="full"><label for="fUbi">Ubicación</label><input id="fUbi" list="listaUbi" value="' + esc(i.ubicacion) + '" placeholder="Ej: Estante A - Repisa 2"><datalist id="listaUbi">' + opciones(D.ubicaciones) + '</datalist></div>' +
    '<div class="full"><label for="fObs">Observaciones</label><textarea id="fObs" rows="2">' + esc(i.observaciones) + '</textarea></div>' +
    '</div>' +
    (codigo ? '' : '<p class="sub">El código se crea automáticamente según la categoría (por ejemplo QMA-094).</p>') +
    '<div class="acciones"><button class="btn claro" type="button" id="bCancelar">Cancelar</button><button class="btn" type="button" id="bGuardar">Guardar</button></div>';
  abrirModal(codigo ? 'Editar ' + codigo : 'Agregar ítem', html);
  $('bCancelar').onclick = function () { codigo ? verItem(codigo) : cerrarModal(); };
  $('bGuardar').onclick = function () {
    var d = { codigo: i.codigo, nombre: $('fNombre').value.trim(), presentacion: $('fPres').value.trim(), cantidad: $('fCant').value,
      categoria: $('fCat').value, estado: $('fEst').value, ubicacion: $('fUbi').value.trim(), observaciones: $('fObs').value.trim() };
    if (!d.nombre) { aviso('El nombre es obligatorio.', true); return; }
    if (!d.categoria) { aviso('Elija una categoría.', true); return; }
    if (d.cantidad !== '' && (isNaN(Number(d.cantidad)) || Number(d.cantidad) < 0)) { aviso('La cantidad debe ser un número igual o mayor a 0.', true); return; }
    var op = encolar('guardarItem', d, (codigo ? 'Edición de ' + codigo : 'Nuevo ítem') + ': ' + d.nombre);
    if (codigo) { aviso(navigator.onLine ? 'Guardado' : 'Guardado en el teléfono. Se subirá cuando haya internet.'); verItem(codigo); return; }
    this.disabled = true; this.textContent = 'Guardando…';
    sincronizar().then(function () {
      var nuevo = RESULTADOS[op.id];
      if (nuevo && buscarItem(nuevo)) { aviso('Ítem agregado: ' + nuevo); verItem(nuevo); } else cerrarModal();
    });
  };
}

function formBaja(codigo) {
  var i = buscarItem(codigo);
  abrirModal('Dar de baja ' + codigo,
    '<p>¿Dar de baja <b>' + esc(i.nombre) + '</b>? No se borra: queda marcado como "Dado de baja" y se guarda en el historial.</p>' +
    '<label for="bMotivo">Motivo</label><input id="bMotivo" placeholder="Ej: quebrado, vencido, perdido">' +
    '<div class="acciones"><button class="btn claro" type="button" id="bCancelar">Cancelar</button><button class="btn rojo" type="button" id="bBaja">Confirmar baja</button></div>');
  $('bCancelar').onclick = function () { verItem(codigo); };
  $('bBaja').onclick = function () {
    encolar('baja', { codigo: codigo, motivo: $('bMotivo').value.trim() }, 'Baja de ' + codigo + ': ' + i.nombre);
    aviso('Ítem dado de baja'); cerrarModal();
  };
}

function formPrestamo(codigo) {
  var i = buscarItem(codigo);
  var max = i.disponibles === null ? '' : ' max="' + i.disponibles + '"';
  abrirModal('Prestar: ' + i.nombre,
    '<div class="grid">' +
    '<div><label for="pCant">Cantidad' + (i.disponibles !== null ? ' (disponibles: ' + i.disponibles + ')' : '') + '</label><input id="pCant" type="number" inputmode="numeric" min="1"' + max + ' value="1"></div>' +
    '<div><label for="pDev">Devolver el</label><input id="pDev" type="date" value="' + hoyMas(D.diasPrestamo) + '"></div>' +
    '<div class="full"><label for="pProf">Quién retira *</label><input id="pProf" placeholder="Nombre del profesor(a)" value="' + esc(leerLS('inv-nombre')) + '"></div>' +
    '<div class="full"><label for="pCurso">Curso / actividad</label><input id="pCurso" placeholder="Ej: 2°B Química, práctico de titulación"></div>' +
    '</div><div class="acciones"><button class="btn claro" type="button" id="bCancelar">Cancelar</button><button class="btn amarillo" type="button" id="bPrestar">Registrar préstamo</button></div>');
  $('bCancelar').onclick = function () { verItem(codigo); };
  $('bPrestar').onclick = function () {
    var cant = Number($('pCant').value), prof = $('pProf').value.trim();
    if (!cant || cant < 1) { aviso('Indique una cantidad válida.', true); return; }
    if (i.disponibles !== null && cant > i.disponibles) { aviso('Solo hay ' + i.disponibles + ' disponible(s).', true); return; }
    if (!prof) { aviso('Escriba el nombre de quien retira.', true); return; }
    guardarLS('inv-nombre', prof);
    var d = { id: nuevoId('P'), codigo: codigo, cantidad: cant, devolucion: $('pDev').value, profesor: prof, curso: $('pCurso').value.trim(), fecha: new Date().toISOString() };
    encolar('prestar', d, 'Préstamo: ' + cant + ' × ' + i.nombre + ' a ' + prof);
    aviso(navigator.onLine ? 'Préstamo registrado' : 'Préstamo guardado en el teléfono. Se subirá cuando haya internet.');
    cerrarModal();
  };
}

function formDevolucion(id) {
  if (!D.puedePrestar) return;
  var p = D.prestamos.filter(function (x) { return x.id === id; })[0];
  if (!p) return;
  abrirModal('Registrar devolución',
    '<p><b>' + esc(p.item) + '</b><br>' + p.cantidad + ' u. prestadas a ' + esc(p.profesor) + ' el ' + esc(p.fecha) + '</p>' +
    '<div class="grid"><div><label for="dDan">¿Cuántas volvieron dañadas o faltan?</label><input id="dDan" type="number" inputmode="numeric" min="0" max="' + p.cantidad + '" value="0"></div>' +
    '<div class="full"><label for="dObs">Observaciones</label><input id="dObs" placeholder="Ej: se quebró un tubo"></div></div>' +
    '<p class="sub">Si indica unidades dañadas o faltantes, se descuentan del inventario.</p>' +
    '<div class="acciones"><button class="btn claro" type="button" id="bCancelar">Cancelar</button><button class="btn" type="button" id="bDev">Confirmar devolución</button></div>');
  $('bCancelar').onclick = cerrarModal;
  $('bDev').onclick = function () {
    var dan = Number($('dDan').value) || 0;
    if (dan < 0 || dan > p.cantidad) { aviso('Las unidades dañadas deben estar entre 0 y ' + p.cantidad + '.', true); return; }
    encolar('devolver', { id: id, observacion: $('dObs').value.trim(), danadas: dan }, 'Devolución: ' + p.cantidad + ' × ' + p.item + ' (' + p.profesor + ')');
    aviso(navigator.onLine ? 'Devolución registrada' : 'Devolución guardada en el teléfono. Se subirá cuando haya internet.');
    cerrarModal();
  };
}

// ============================================================
//  fotos
// ============================================================
var FOTO_PARA = '';
function tomarFoto(codigo) { FOTO_PARA = codigo; $('inputFoto').value = ''; $('inputFoto').click(); }

function achicarFoto(archivo) {
  return new Promise(function (ok, mal) {
    var url = URL.createObjectURL(archivo), img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var lados = [360, 300, 240, 200], calidades = [0.72, 0.6, 0.5, 0.4], res = '';
      for (var a = 0; a < lados.length; a++) {
        var esc_ = Math.min(1, lados[a] / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * esc_); c.height = Math.round(img.naturalHeight * esc_);
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        for (var q = 0; q < calidades.length; q++) {
          res = c.toDataURL('image/jpeg', calidades[q]);
          if (res.length < 40000) return ok(res);
        }
      }
      res.length < 44000 ? ok(res) : mal(new Error('No se pudo achicar la foto.'));
    };
    img.onerror = function () { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la imagen.')); };
    img.src = url;
  });
}

function vistaPreviaFoto(codigo, foto) {
  var i = buscarItem(codigo);
  abrirModal('Foto: ' + i.nombre,
    '<img class="foto-grande" src="' + foto + '" alt="Vista previa">' +
    '<p class="sub">Se guarda una foto pequeña para que cargue rápido y funcione sin internet.</p>' +
    '<div class="acciones"><button class="btn claro" type="button" id="bOtra">Tomar otra</button><button class="btn amarillo" type="button" id="bUsar">Guardar foto</button></div>');
  $('bOtra').onclick = function () { tomarFoto(codigo); };
  $('bUsar').onclick = function () {
    FOTOS[codigo] = foto; Almacen.guardar('foto:' + codigo, foto);
    encolar('foto', { codigo: codigo, foto: foto }, 'Foto de ' + codigo + ': ' + i.nombre);
    aviso('Foto guardada'); verItem(codigo);
  };
}

// ============================================================
//  conexión de la cuenta
// ============================================================
function conectarCon(token) {
  token = String(token || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (token.length !== 16) { aviso('El código debe tener 16 letras y números.', true); return; }
  TOKEN = token.match(/.{4}/g).join('-');
  guardarLS('inv-token', TOKEN);
  $('cargando').classList.remove('oculto'); $('v-conectar').classList.add('oculto');
  sincronizar().then(function () {
    if (!TOKEN) return;
    if (!BASE) { aviso('No se pudo conectar. Revise su internet e intente otra vez.', true); desconectar(true); return; }
    aviso('¡Cuenta conectada! ' + BASE.usuario);
    mostrar('inventario');
  });
}

function desconectar(silencioso) {
  TOKEN = ''; BASE = null; D = null; COLA = []; FOTOS = {}; FOTOS_VER = {};
  guardarLS('inv-token', null); guardarLS('inv-ultima', null);
  Almacen.vaciar();
  cerrarModal();
  $('cargando').classList.add('oculto');
  mostrar('conectar');
  if (!silencioso) aviso('Dispositivo desconectado');
}

// ============================================================
//  abrir por código (QR o escrito)
// ============================================================
function codigoDesdeTexto(texto) {
  texto = String(texto || '').trim();
  try {
    var u = new URL(texto);
    var c = u.searchParams.get('codigo');
    if (c) return c.trim().toUpperCase();
  } catch (e) {}
  return texto.toUpperCase();
}
window.abrirPorCodigo = function (texto) {
  if (!D) return false;
  var c = codigoDesdeTexto(texto);
  if (!buscarItem(c)) return false;
  if (VISTA !== 'inventario' && VISTA !== 'prestamos') mostrar('inventario');
  verItem(c);
  return true;
};

// ============================================================
//  eventos e inicio
// ============================================================
function eventos() {
  document.querySelectorAll('nav button').forEach(function (b) { b.onclick = function () { mostrar(b.dataset.vista); }; });
  var tB;
  $('buscar').addEventListener('input', function () { clearTimeout(tB); tB = setTimeout(function () { LIMITE = 60; pintarInventario(); }, 150); });
  ['fCategoria', 'fEstado'].forEach(function (id) { $(id).addEventListener('change', function () { LIMITE = 60; pintarInventario(); }); });
  $('btnMas').onclick = function () { LIMITE += 60; pintarInventario(); };
  var tE; ['eBuscar', 'eCategoria', 'eUbicacion'].forEach(function (id) { $(id).addEventListener('input', function () { clearTimeout(tE); tE = setTimeout(pintarEtiquetas, 250); }); });
  $('btnNuevo').onclick = function () { formItem(''); };
  $('btnImprimir').onclick = function () { window.print(); };
  $('lista').onclick = function (e) { var b = e.target.closest('[data-codigo]'); if (b) verItem(b.getAttribute('data-codigo')); };
  $('listaPrestamos').onclick = function (e) {
    var b = e.target.closest('[data-prestamo]'); if (!b) return;
    if (D.puedePrestar) formDevolucion(b.getAttribute('data-prestamo'));
  };
  $('estadoSync').onclick = function () { if (TOKEN && D) verEstado(); };
  $('mCerrar').onclick = cerrarModal;
  $('modal').addEventListener('click', function (e) { if (e.target === this) cerrarModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrarModal(); });
  $('inputFoto').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f || !FOTO_PARA) return;
    achicarFoto(f).then(function (foto) { vistaPreviaFoto(FOTO_PARA, foto); }, function (e) { aviso(e.message, true); });
  });
  $('btnConectar').onclick = function (e) {
    e.preventDefault();
    if (!CFG.LOGIN_URL) { aviso('Falta configurar la dirección de conexión (js/config.js).', true); return; }
    location.href = CFG.LOGIN_URL + (CFG.LOGIN_URL.indexOf('?') === -1 ? '?' : '&') + 'vincular=1';
  };
  $('btnUsarCodigo').onclick = function () { conectarCon($('codigoConexion').value); };
  $('dominioTxt').textContent = '@' + (CFG.DOMINIO || 'colegio');

  window.addEventListener('online', function () { RED_OK = true; sincronizar(); });
  window.addEventListener('offline', function () { RED_OK = false; pintarEstado(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') sincronizar(); });
  setInterval(function () { if (document.visibilityState === 'visible' && navigator.onLine) sincronizar(); }, 120000);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); INSTALAR = e; if (VISTA === 'cuenta') pintarCuenta(); });
}

function registrarSW() {
  if (!('serviceWorker' in navigator)) return;
  var habia = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(function () {});
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (habia && !$('modal').classList.contains('oculto')) return; // no interrumpir un formulario
    if (habia) location.reload();
  });
}

function inicio() {
  eventos();
  registrarSW();
  var params = new URLSearchParams(location.search);
  var codigoInicial = params.get('codigo');
  var h = location.hash.match(/conectar=([^&]+)/);
  if (codigoInicial || h) history.replaceState(null, '', location.pathname);

  if (h) { conectarCon(decodeURIComponent(h[1])); return; }
  TOKEN = leerLS('inv-token');
  if (!TOKEN) { $('cargando').classList.add('oculto'); mostrar('conectar'); return; }

  Promise.all([Almacen.leer('base'), Almacen.leer('cola'), Almacen.leerPrefijo('foto:'), Almacen.leer('fotosVer')])
    .catch(function () { return [null, [], {}, {}]; })
    .then(function (r) {
      BASE = r[0] || null; COLA = r[1] || []; FOTOS = r[2] || {}; FOTOS_VER = r[3] || {};
      if (BASE) { prepararSelects(); mostrar('inventario'); recalcular(); if (codigoInicial) verItem(codigoInicial.toUpperCase()); }
      return sincronizar().then(function () {
        if (!BASE) { $('cargando').textContent = 'No se pudo cargar el inventario. Revise su conexión a internet.'; return; }
        if (VISTA === 'conectar' || $('v-inventario').classList.contains('oculto') && VISTA === 'inventario') mostrar('inventario');
        if (codigoInicial && !r[0]) verItem(codigoInicial.toUpperCase());
      });
    });
}

inicio();
