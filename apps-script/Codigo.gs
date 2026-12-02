/**
 * INVENTARIO LABORATORIO DE CIENCIAS · servidor (versión 2)
 *
 * En Apps Script este archivo se llama "Código.gs". Reemplace todo su contenido por este texto.
 * La configuración (administradores, dominio, etc.) está en el archivo "Configuracion.gs".
 *
 * Este servidor atiende dos cosas:
 *   1. La app antigua (Index.html), que sigue funcionando igual.
 *   2. La app nueva instalable (en GitHub Pages), que habla con doPost() usando un "código de conexión".
 *
 * No es necesario modificar nada de este archivo.
 */

// Nombres de las pestañas de la planilla.
const HOJA_INVENTARIO = 'Inventario';
const HOJA_PRESTAMOS = 'Préstamos';
const HOJA_HISTORIAL = 'Historial';
const HOJA_LISTAS = 'Listas';
const HOJA_FOTOS = 'Fotos';                 // se crea sola
const HOJA_OPERACIONES = 'Sincronización';  // se crea sola

const VERSION_SERVIDOR = 2;
const MAX_FOTO = 45000; // caracteres (una celda admite 50.000)

const ZONA = Session.getScriptTimeZone();

// ============================================================
//  ENTRADAS WEB
// ============================================================

/**
 * GET:
 *   ?vincular=1     → página que entrega el código de conexión para la app nueva
 *   ?codigo=QMA-001 → app antigua abierta en la ficha de ese ítem (QR antiguos)
 *   (sin nada)      → app antigua
 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.vincular) return paginaVincular_();
  if (p.estado) return json_({ ok: true, version: VERSION_SERVIDOR });
  const t = HtmlService.createTemplateFromFile('Index');
  t.codigoInicial = p.codigo ? String(p.codigo) : '';
  return t.evaluate()
    .setTitle(NOMBRE_APP)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** API de la app nueva. Recibe JSON (como texto) y responde JSON. */
function doPost(e) {
  let pedido;
  try {
    pedido = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Pedido inválido.' });
  }
  try {
    const correo = correoDeToken_(pedido.token);
    if (!correo) return json_({ ok: false, error: 'Código de conexión no válido. Vuelva a conectar su cuenta.', reconectar: true });
    let res;
    switch (pedido.accion) {
      case 'datos': res = obtenerDatos_(correo); break;
      case 'fotos': res = fotos_(pedido.codigos || []); break;
      case 'historial': res = historialItem(pedido.codigo); break;
      case 'sincronizar': res = sincronizar_(correo, pedido.ops || []); break;
      case 'crearCodigo': res = crearCodigoPara_(correo, pedido.para); break;
      default: throw new Error('Acción desconocida.');
    }
    return json_({ ok: true, datos: res });
  } catch (err) {
    return json_({ ok: false, error: err.message || String(err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Menú dentro de la planilla. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🔬 Inventario')
    .addItem('Ver enlace de la aplicación', 'mostrarEnlace')
    .addItem('Crear código de conexión para un profesor', 'crearCodigoMenu')
    .addItem('Desconectar a todos los teléfonos', 'desconectarTodos')
    .addToUi();
}

function mostrarEnlace() {
  SpreadsheetApp.getUi().alert('App para profesores (compártala):\n\n' + URL_APP);
}

/** Borra todos los códigos de conexión: cada persona tendrá que volver a conectar su cuenta. */
function desconectarTodos() {
  const props = PropertiesService.getScriptProperties();
  const todas = props.getProperties();
  Object.keys(todas).forEach(function (k) { if (k.indexOf('tk_') === 0) props.deleteProperty(k); });
  SpreadsheetApp.getUi().alert('Listo. Todos deberán volver a conectar su cuenta en la app.');
}

// ============================================================
//  CÓDIGO DE CONEXIÓN (identifica a cada profesor en la app nueva)
// ============================================================

function paginaVincular_() {
  const correo = correoUsuario_();
  const dominioOk = !!correo && correo.split('@')[1] === String(DOMINIO_COLEGIO).toLowerCase();
  let cuerpo;
  if (!dominioOk) {
    cuerpo = '<h1>No pudimos reconocer tu cuenta</h1>' +
      '<p>Abre este enlace con tu correo <b>@' + esc_(DOMINIO_COLEGIO) + '</b>.</p>' +
      '<p class="sub">Si tienes varias cuentas de Google en este navegador, ábrelo en una pestaña de incógnito e ingresa solo con la del colegio.</p>';
  } else {
    const token = nuevoToken_(correo);
    const url = URL_APP + '#conectar=' + encodeURIComponent(token);
    cuerpo = '<h1>¡Cuenta reconocida!</h1>' +
      '<p>' + esc_(correo) + '</p>' +
      '<a class="btn" href="' + esc_(url) + '" target="_top">Volver a la app</a>' +
      '<p class="sub">Si la app no queda conectada (pasa a veces en iPhone), copia este código y pégalo en la app:</p>' +
      '<div class="codigo">' + esc_(token) + '</div>';
  }
  const html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>body{margin:0;font-family:Segoe UI,Roboto,Arial,sans-serif;background:#F4F6FA;color:#1D2733;text-align:center;padding:40px 18px}' +
    'h1{color:#0B2B4E;font-size:22px}.sub{color:#5F6B7A;font-size:14px}' +
    '.btn{display:inline-block;background:#EEE01F;color:#0B2B4E;font-weight:700;padding:14px 26px;border-radius:10px;text-decoration:none;font-size:17px;margin:14px 0}' +
    '.codigo{font-family:Consolas,monospace;font-size:24px;letter-spacing:2px;background:#fff;border:2px dashed #005198;border-radius:10px;padding:14px;display:inline-block;user-select:all}</style>' +
    '</head><body>' + cuerpo + '</body></html>';
  return HtmlService.createHtmlOutput(html).setTitle('Conectar cuenta · ' + NOMBRE_APP)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Un administrador crea un código para alguien que no tiene el correo del colegio en su teléfono.
 * "para" es el correo o el nombre de esa persona: así quedará registrado en sus préstamos.
 */
function crearCodigoPara_(admin, para) {
  exigirAdmin_(admin);
  para = String(para || '').trim();
  if (para.length < 3) throw new Error('Escriba el nombre o correo del profesor(a).');
  if (para.indexOf('@') !== -1) para = para.toLowerCase();
  const t = nuevoToken_(para);
  registrar_(admin, 'Código de conexión', '', 'Creado para ' + para);
  return t;
}

/** Menú de la planilla: crear código de conexión. */
function crearCodigoMenu() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Crear código de conexión', 'Nombre o correo del profesor(a):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const t = crearCodigoPara_(correoUsuario_(), r.getResponseText());
  ui.alert('Código para ' + r.getResponseText().trim() + ':\n\n' + t +
    '\n\nEn la app, toca "¿Te mostró un código? Pégalo aquí" y escríbelo.');
}

function nuevoToken_(correo) {
  const letras = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random());
  let t = '';
  for (let i = 0; i < 16; i++) {
    t += letras.charAt((bytes[i] + 256) % letras.length);
    if (i % 4 === 3 && i < 15) t += '-';
  }
  PropertiesService.getScriptProperties().setProperty('tk_' + t, JSON.stringify({ correo: correo, creado: new Date().toISOString() }));
  return t;
}

function correoDeToken_(token) {
  if (!token) return '';
  const limpio = String(token).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (limpio.length !== 16) return '';
  const t = limpio.match(/.{4}/g).join('-');
  const v = PropertiesService.getScriptProperties().getProperty('tk_' + t);
  if (!v) return '';
  try { return String(JSON.parse(v).correo || ''); } catch (e) { return ''; }
}

// ============================================================
//  UTILIDADES
// ============================================================

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function hoja_(nombre) {
  const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
  if (!h) throw new Error('No se encontró la pestaña "' + nombre + '" en la planilla.');
  return h;
}

/** Devuelve la pestaña; si no existe la crea con esos encabezados. */
function hojaOCrear_(nombre, encabezados) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName(nombre);
  if (!h) {
    h = ss.insertSheet(nombre);
    h.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight('bold');
    h.setFrozenRows(1);
  }
  return h;
}

function correoUsuario_() {
  return (Session.getActiveUser().getEmail() || '').toLowerCase().trim();
}

function esAdmin_(correo) {
  const lista = ADMINISTRADORES.map(function (c) { return c.toLowerCase().trim(); });
  return !!correo && lista.indexOf(correo) !== -1;
}

function exigirAdmin_(correo) {
  if (!esAdmin_(correo)) throw new Error('Solo los administradores pueden hacer esto.');
}

function exigirPrestar_(correo) {
  if (!PROFESORES_PUEDEN_PRESTAR && !esAdmin_(correo)) throw new Error('Solo los administradores pueden registrar préstamos y devoluciones.');
}

function fmtFecha_(v, conHora) {
  if (v instanceof Date) return Utilities.formatDate(v, ZONA, conHora ? 'dd-MM-yyyy HH:mm' : 'dd-MM-yyyy');
  return v === null || v === undefined ? '' : String(v);
}

function isoFecha_(v) {
  return v instanceof Date ? Utilities.formatDate(v, ZONA, 'yyyy-MM-dd') : '';
}

function aFecha_(texto) {
  // recibe 'yyyy-MM-dd' desde el formulario
  if (!texto) return '';
  const p = String(texto).split('-');
  if (p.length !== 3) return texto;
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

/** Lee una hoja como lista de objetos usando la fila 1 como encabezados. */
function leer_(nombre, hoja) {
  const h = hoja || hoja_(nombre);
  const datos = h.getDataRange().getValues();
  const enc = datos.shift().map(function (x) { return String(x).trim(); });
  return {
    hoja: h,
    enc: enc,
    filas: datos.map(function (f, i) {
      const o = { _fila: i + 2 };
      enc.forEach(function (k, j) { o[k] = f[j]; });
      return o;
    }),
  };
}

function col_(enc, nombre) {
  const i = enc.indexOf(nombre);
  if (i === -1) throw new Error('Falta la columna "' + nombre + '".');
  return i + 1;
}

function registrar_(usuario, accion, codigo, detalle) {
  hoja_(HOJA_HISTORIAL).appendRow([new Date(), usuario || 'desconocido', accion, codigo || '', detalle || '']);
}

function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ============================================================
//  LECTURA DE DATOS
// ============================================================

function itemsYPrestamos_() {
  const inv = leer_(HOJA_INVENTARIO);
  const pre = leer_(HOJA_PRESTAMOS);

  const activos = pre.filas.filter(function (p) { return p['Estado'] === 'Prestado'; });
  const prestadoPorCodigo = {};
  activos.forEach(function (p) {
    prestadoPorCodigo[p['Código']] = (prestadoPorCodigo[p['Código']] || 0) + (Number(p['Cantidad']) || 0);
  });

  const items = inv.filas.filter(function (r) { return r['Código'] !== ''; }).map(function (r) {
    const cant = r['Cantidad'] === '' ? null : Number(r['Cantidad']);
    const prest = prestadoPorCodigo[r['Código']] || 0;
    return {
      codigo: String(r['Código']),
      nombre: String(r['Nombre']),
      presentacion: String(r['Presentación'] || ''),
      categoria: String(r['Categoría'] || ''),
      cantidad: cant,
      prestados: prest,
      disponibles: cant === null ? null : Math.max(cant - prest, 0),
      ubicacion: String(r['Ubicación'] || ''),
      estado: String(r['Estado'] || ''),
      observaciones: String(r['Observaciones'] || ''),
      modificado: fmtFecha_(r['Última modificación']),
      modificadoPor: String(r['Modificado por'] || ''),
    };
  });

  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const prestamos = activos.map(function (p) {
    const dev = p['Devolución esperada'];
    return {
      id: String(p['ID']),
      codigo: String(p['Código']),
      item: String(p['Ítem']),
      cantidad: Number(p['Cantidad']) || 0,
      profesor: String(p['Profesor(a)']),
      correo: String(p['Correo'] || ''),
      curso: String(p['Curso / Actividad'] || ''),
      fecha: fmtFecha_(p['Fecha préstamo'], true),
      devolucion: fmtFecha_(dev),
      devolucionISO: isoFecha_(dev),
      atrasado: dev instanceof Date && dev < hoy,
    };
  });
  return { items: items, prestamos: prestamos };
}

function obtenerDatos_(correo) {
  const base = itemsYPrestamos_();
  const lis = leer_(HOJA_LISTAS);

  const categorias = [], prefijos = {}, estados = [], ubicaciones = [];
  lis.filas.forEach(function (r) {
    if (r['Categoría']) { categorias.push(String(r['Categoría'])); prefijos[r['Categoría']] = String(r['Prefijo código']); }
    if (r['Estado']) estados.push(String(r['Estado']));
    if (r['Ubicación']) ubicaciones.push(String(r['Ubicación']));
  });
  base.items.forEach(function (i) { if (i.ubicacion && ubicaciones.indexOf(i.ubicacion) === -1) ubicaciones.push(i.ubicacion); });

  return {
    usuario: correo,
    admin: esAdmin_(correo),
    puedePrestar: PROFESORES_PUEDEN_PRESTAR || esAdmin_(correo),
    puedeFotos: PROFESORES_PUEDEN_SUBIR_FOTOS || esAdmin_(correo),
    colegio: NOMBRE_COLEGIO,
    app: NOMBRE_APP,
    url: ScriptApp.getService().getUrl(),
    urlApp: URL_APP,
    diasPrestamo: DIAS_PRESTAMO_POR_DEFECTO,
    items: base.items,
    prestamos: base.prestamos,
    categorias: categorias,
    prefijos: prefijos,
    estados: estados,
    ubicaciones: ubicaciones,
    fotos: versionesFotos_(),
    servidor: VERSION_SERVIDOR,
    generado: new Date().toISOString(),
  };
}

function historialItem(codigo) {
  const h = leer_(HOJA_HISTORIAL);
  return h.filas.filter(function (r) { return String(r['Código']) === String(codigo); })
    .slice(-15).reverse().map(function (r) {
      return { fecha: fmtFecha_(r['Fecha'], true), usuario: String(r['Usuario']), accion: String(r['Acción']), detalle: String(r['Detalle']) };
    });
}

// ============================================================
//  FOTOS (miniaturas guardadas como texto en la pestaña "Fotos")
// ============================================================

function hojaFotos_() {
  return hojaOCrear_(HOJA_FOTOS, ['Código', 'Foto', 'Actualizada', 'Por']);
}

/** { codigo: versión } para que la app sepa qué fotos descargar. */
function versionesFotos_() {
  const f = leer_(HOJA_FOTOS, hojaFotos_());
  const v = {};
  f.filas.forEach(function (r) {
    if (r['Código'] && r['Foto']) {
      const a = r['Actualizada'];
      v[String(r['Código'])] = a instanceof Date ? a.getTime() : String(a || '1');
    }
  });
  return v;
}

function fotos_(codigos) {
  const quiero = {};
  codigos.slice(0, 80).forEach(function (c) { quiero[String(c)] = true; });
  const f = leer_(HOJA_FOTOS, hojaFotos_());
  const res = {};
  f.filas.forEach(function (r) {
    const c = String(r['Código']);
    if (quiero[c] && r['Foto']) res[c] = String(r['Foto']);
  });
  return res;
}

function guardarFoto_(correo, codigo, foto) {
  if (!PROFESORES_PUEDEN_SUBIR_FOTOS) exigirAdmin_(correo);
  foto = String(foto || '');
  if (foto && !/^data:image\/(jpeg|png|webp);base64,/.test(foto)) throw new Error('La foto no tiene un formato válido.');
  if (foto.length > MAX_FOTO) throw new Error('La foto es demasiado grande.');
  const existe = itemsYPrestamos_().items.some(function (i) { return i.codigo === codigo; });
  if (!existe) throw new Error('No se encontró el ítem ' + codigo + '.');
  const f = leer_(HOJA_FOTOS, hojaFotos_());
  const r = f.filas.filter(function (x) { return String(x['Código']) === codigo; })[0];
  const fila = r ? r._fila : f.hoja.getLastRow() + 1;
  f.hoja.getRange(fila, 1, 1, 4).setValues([[codigo, foto, new Date(), correo]]);
  registrar_(correo, foto ? 'Foto' : 'Foto eliminada', codigo, foto ? 'Se actualizó la foto' : '');
  return true;
}

// ============================================================
//  SINCRONIZACIÓN (cambios hechos en la app nueva, con o sin internet)
// ============================================================

/**
 * Recibe una lista de cambios [{id, tipo, datos}] y los aplica en orden.
 * Cada cambio tiene un id único: si llega dos veces, se aplica una sola vez.
 * Devuelve [{id, ok, error?, resultado?}].
 */
function sincronizar_(correo, ops) {
  if (!Array.isArray(ops)) throw new Error('Lista de cambios inválida.');
  return conBloqueo_(function () {
    const hOps = hojaOCrear_(HOJA_OPERACIONES, ['ID cambio', 'Recibido', 'Usuario', 'Tipo', 'Resultado', 'Detalle']);
    const previas = {};
    leer_(HOJA_OPERACIONES, hOps).filas.forEach(function (r) { previas[String(r['ID cambio'])] = r; });

    return ops.slice(0, 50).map(function (op) {
      const id = String(op && op.id || '');
      if (!id) return { id: id, ok: false, error: 'Cambio sin identificador.' };
      const ya = previas[id];
      if (ya) {
        return ya['Resultado'] === 'OK'
          ? { id: id, ok: true, resultado: String(ya['Detalle'] || ''), repetido: true }
          : { id: id, ok: false, error: String(ya['Detalle'] || 'Error') };
      }
      let r;
      try {
        r = { id: id, ok: true, resultado: aplicarOp_(correo, op) };
      } catch (err) {
        r = { id: id, ok: false, error: err.message || String(err) };
      }
      hOps.appendRow([id, new Date(), correo, String(op.tipo || ''), r.ok ? 'OK' : 'Error', r.ok ? String(r.resultado == null ? '' : r.resultado) : r.error]);
      previas[id] = { 'Resultado': r.ok ? 'OK' : 'Error', 'Detalle': r.ok ? r.resultado : r.error };
      return r;
    });
  });
}

function aplicarOp_(correo, op) {
  const d = op.datos || {};
  switch (op.tipo) {
    case 'prestar': return prestar_(correo, d);
    case 'devolver': devolver_(correo, d.id, d.observacion, d.danadas); return '';
    case 'guardarItem': return guardarItem_(correo, d);
    case 'baja': darDeBaja_(correo, d.codigo, d.motivo); return '';
    case 'foto': guardarFoto_(correo, String(d.codigo || ''), d.foto); return '';
    default: throw new Error('Tipo de cambio desconocido: ' + op.tipo);
  }
}

// ============================================================
//  ÍTEMS
// ============================================================

function guardarItem_(correo, item) {
  exigirAdmin_(correo);
  const inv = leer_(HOJA_INVENTARIO);
  const enc = inv.enc;
  if (!item.nombre || !String(item.nombre).trim()) throw new Error('El nombre es obligatorio.');
  if (!item.categoria) throw new Error('Elija una categoría.');
  const cantidad = (item.cantidad === '' || item.cantidad === null || item.cantidad === undefined) ? '' : Number(item.cantidad);
  if (cantidad !== '' && (isNaN(cantidad) || cantidad < 0)) throw new Error('La cantidad debe ser un número igual o mayor a 0.');

  let fila, codigo = item.codigo, accion;
  if (codigo) {
    const r = inv.filas.filter(function (x) { return String(x['Código']) === codigo; })[0];
    if (!r) throw new Error('No se encontró el ítem ' + codigo + '.');
    fila = r._fila; accion = 'Edición';
  } else {
    codigo = nuevoCodigo_(item.categoria, inv.filas);
    fila = inv.hoja.getLastRow() + 1; accion = 'Alta';
  }
  const valores = {
    'Código': codigo,
    'Nombre': String(item.nombre).trim(),
    'Presentación': item.presentacion || '',
    'Categoría': item.categoria,
    'Cantidad': cantidad,
    'Ubicación': item.ubicacion || '',
    'Estado': item.estado || (cantidad === '' ? 'Por contar' : (cantidad === 0 ? 'Agotado' : 'Disponible')),
    'Observaciones': item.observaciones || '',
    'Última modificación': new Date(),
    'Modificado por': correo,
  };
  const filaValores = enc.map(function (k) { return k in valores ? valores[k] : ''; });
  inv.hoja.getRange(fila, 1, 1, enc.length).setValues([filaValores]);
  inv.hoja.getRange(fila, col_(enc, 'Última modificación')).setNumberFormat('dd-MM-yyyy');
  registrar_(correo, accion, codigo, valores['Nombre'] + ' | cant: ' + (cantidad === '' ? '—' : cantidad) + ' | ' + valores['Estado'] + (valores['Ubicación'] ? ' | ' + valores['Ubicación'] : ''));
  return codigo;
}

function nuevoCodigo_(categoria, filas) {
  const lis = leer_(HOJA_LISTAS).filas;
  const r = lis.filter(function (x) { return x['Categoría'] === categoria; })[0];
  const pref = r && r['Prefijo código'] ? String(r['Prefijo código']) : 'ITM';
  let max = 0;
  filas.forEach(function (f) {
    const m = String(f['Código']).match(new RegExp('^' + pref + '-(\\d+)$'));
    if (m) max = Math.max(max, Number(m[1]));
  });
  return pref + '-' + ('00' + (max + 1)).slice(-3);
}

/** No borra la fila: la marca como "Dado de baja" para no perder el historial. */
function darDeBaja_(correo, codigo, motivo) {
  exigirAdmin_(correo);
  const inv = leer_(HOJA_INVENTARIO);
  const r = inv.filas.filter(function (x) { return String(x['Código']) === codigo; })[0];
  if (!r) throw new Error('No se encontró el ítem ' + codigo + '.');
  inv.hoja.getRange(r._fila, col_(inv.enc, 'Estado')).setValue('Dado de baja');
  inv.hoja.getRange(r._fila, col_(inv.enc, 'Última modificación')).setValue(new Date()).setNumberFormat('dd-MM-yyyy');
  inv.hoja.getRange(r._fila, col_(inv.enc, 'Modificado por')).setValue(correo);
  registrar_(correo, 'Baja', codigo, (r['Nombre'] || '') + (motivo ? ' | Motivo: ' + motivo : ''));
  return true;
}

// ============================================================
//  PRÉSTAMOS
// ============================================================

function prestar_(correo, datos) {
  exigirPrestar_(correo);
  const pre = hoja_(HOJA_PRESTAMOS);
  // Si la app ya trae un ID (préstamo hecho sin internet) se usa ese, para poder devolverlo después.
  const id = datos.id ? String(datos.id) : 'P' + Utilities.formatDate(new Date(), ZONA, 'yyMMddHHmmss');
  const existentes = leer_(HOJA_PRESTAMOS, pre).filas;
  if (existentes.some(function (p) { return String(p['ID']) === id; })) return id;

  const it = itemsYPrestamos_().items.filter(function (x) { return x.codigo === datos.codigo; })[0];
  if (!it) throw new Error('No se encontró el ítem.');
  const cant = Number(datos.cantidad);
  if (!cant || cant < 1) throw new Error('Indique una cantidad válida.');
  if (it.estado === 'Dado de baja') throw new Error('Este ítem está dado de baja.');
  if (it.disponibles !== null && cant > it.disponibles) throw new Error('Solo hay ' + it.disponibles + ' disponible(s) de ' + it.nombre + '.');
  const profesor = String(datos.profesor || '').trim();
  if (!profesor) throw new Error('Escriba el nombre de quien retira.');

  const cuando = datos.fecha ? new Date(datos.fecha) : new Date();
  pre.appendRow([id, it.codigo, it.nombre + (it.presentacion ? ' (' + it.presentacion + ')' : ''), cant, profesor, correo,
    datos.curso || '', isNaN(cuando) ? new Date() : cuando, aFecha_(datos.devolucion), '', 'Prestado', '']);
  const f = pre.getLastRow();
  pre.getRange(f, 8).setNumberFormat('dd-MM-yyyy HH:mm');
  pre.getRange(f, 9).setNumberFormat('dd-MM-yyyy');
  registrar_(correo || profesor, 'Préstamo', it.codigo, cant + ' u. a ' + profesor + (datos.curso ? ' (' + datos.curso + ')' : ''));
  return id;
}

function devolver_(correo, id, observacion, cantidadDanada) {
  exigirPrestar_(correo);
  const pre = leer_(HOJA_PRESTAMOS);
  const p = pre.filas.filter(function (x) { return String(x['ID']) === String(id); })[0];
  if (!p) throw new Error('No se encontró el préstamo.');
  if (p['Estado'] !== 'Prestado') return true; // ya estaba devuelto
  pre.hoja.getRange(p._fila, col_(pre.enc, 'Fecha devolución')).setValue(new Date()).setNumberFormat('dd-MM-yyyy HH:mm');
  pre.hoja.getRange(p._fila, col_(pre.enc, 'Estado')).setValue('Devuelto');
  let obs = observacion || '';
  const danada = Math.min(Number(cantidadDanada) || 0, Number(p['Cantidad']) || 0);
  if (danada > 0) {
    obs = (obs ? obs + ' | ' : '') + danada + ' u. dañada(s)/perdida(s)';
    const inv = leer_(HOJA_INVENTARIO);
    const r = inv.filas.filter(function (x) { return String(x['Código']) === String(p['Código']); })[0];
    if (r && r['Cantidad'] !== '') {
      const nueva = Math.max(Number(r['Cantidad']) - danada, 0);
      inv.hoja.getRange(r._fila, col_(inv.enc, 'Cantidad')).setValue(nueva);
      if (nueva === 0) inv.hoja.getRange(r._fila, col_(inv.enc, 'Estado')).setValue('Agotado');
    }
  }
  pre.hoja.getRange(p._fila, col_(pre.enc, 'Observaciones')).setValue(obs);
  registrar_(correo || String(p['Profesor(a)']), 'Devolución', String(p['Código']),
    p['Cantidad'] + ' u. devueltas por ' + p['Profesor(a)'] + (obs ? ' | ' + obs : ''));
  return true;
}

// ============================================================
//  FUNCIONES DE LA APP ANTIGUA (Index.html) · siguen funcionando igual
// ============================================================

function obtenerDatos() { return obtenerDatos_(correoUsuario_()); }
function guardarItem(item) { const c = correoUsuario_(); return conBloqueo_(function () { return guardarItem_(c, item); }); }
function darDeBaja(codigo, motivo) { const c = correoUsuario_(); return conBloqueo_(function () { return darDeBaja_(c, codigo, motivo); }); }
function prestar(datos) { const c = correoUsuario_(); return conBloqueo_(function () { return prestar_(c, datos); }); }
function devolver(id, obs, danada) { const c = correoUsuario_(); return conBloqueo_(function () { return devolver_(c, id, obs, danada); }); }
