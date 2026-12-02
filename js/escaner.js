/* Escáner de códigos QR con la cámara.
   Usa el lector nativo del teléfono si existe (Android/Chrome) y si no, la librería jsQR (iPhone). */
(function () {
  var video = document.getElementById('video');
  var caja = document.getElementById('escaner');
  var msg = document.getElementById('escanerMsg');
  var flujo = null, activo = false, detector = null, lienzo = null, ultimoMalo = '', jsqrCargado = null;

  function cargarJsQR() {
    if (window.jsQR) return Promise.resolve();
    if (jsqrCargado) return jsqrCargado;
    jsqrCargado = new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = 'vendor/jsQR.js'; s.onload = ok; s.onerror = function () { jsqrCargado = null; mal(); };
      document.head.appendChild(s);
    });
    return jsqrCargado;
  }

  function prepararDetector() {
    if (detector !== null) return Promise.resolve();
    if ('BarcodeDetector' in window) {
      return window.BarcodeDetector.getSupportedFormats().then(function (f) {
        if (f.indexOf('qr_code') !== -1) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        else detector = false;
      }, function () { detector = false; }).then(function () { if (!detector) return cargarJsQR(); });
    }
    detector = false;
    return cargarJsQR();
  }

  function leerCuadro() {
    if (!activo) return;
    if (video.readyState < 2) { setTimeout(leerCuadro, 150); return; }
    var p;
    if (detector) {
      p = detector.detect(video).then(function (r) { return r.length ? r[0].rawValue : null; }, function () { return null; });
    } else {
      var w = video.videoWidth, h = video.videoHeight, k = Math.min(1, 640 / Math.max(w, h));
      lienzo = lienzo || document.createElement('canvas');
      lienzo.width = Math.round(w * k); lienzo.height = Math.round(h * k);
      var g = lienzo.getContext('2d', { willReadFrequently: true });
      g.drawImage(video, 0, 0, lienzo.width, lienzo.height);
      var img = g.getImageData(0, 0, lienzo.width, lienzo.height);
      var r = window.jsQR ? window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' }) : null;
      p = Promise.resolve(r ? r.data : null);
    }
    p.then(function (texto) {
      if (!activo) return;
      if (texto) {
        if (window.abrirPorCodigo(texto)) {
          if (navigator.vibrate) navigator.vibrate(80);
          cerrar(); return;
        }
        if (texto !== ultimoMalo) { ultimoMalo = texto; msg.textContent = 'Ese QR no es de un material del inventario.'; }
      }
      setTimeout(leerCuadro, detector ? 120 : 180);
    });
  }

  function abrir() {
    caja.classList.remove('oculto');
    msg.textContent = 'Iniciando cámara…';
    ultimoMalo = '';
    document.getElementById('codigoManual').value = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg.textContent = 'Este navegador no permite usar la cámara. Escribe el código abajo.';
      return;
    }
    Promise.all([
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
      prepararDetector().catch(function () {}),
    ]).then(function (r) {
      flujo = r[0];
      if (caja.classList.contains('oculto')) { detener(); return; }
      video.srcObject = flujo;
      return video.play().then(function () {
        activo = true;
        msg.textContent = (detector || window.jsQR) ? '' : 'No se pudo cargar el lector. Escribe el código abajo.';
        leerCuadro();
      });
    }).catch(function (e) {
      msg.textContent = e && e.name === 'NotAllowedError'
        ? 'La app no tiene permiso para usar la cámara. Actívalo en los ajustes del navegador, o escribe el código abajo.'
        : 'No se pudo abrir la cámara. Escribe el código abajo.';
    });
  }

  function detener() {
    activo = false;
    if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); });
    flujo = null; video.srcObject = null;
  }
  function cerrar() { detener(); caja.classList.add('oculto'); }

  function manual() {
    var v = document.getElementById('codigoManual').value;
    if (!v.trim()) return;
    if (window.abrirPorCodigo(v)) cerrar();
    else msg.textContent = 'No existe el código "' + v.trim().toUpperCase() + '".';
  }

  document.getElementById('btnEscanear').onclick = abrir;
  document.getElementById('cerrarEscaner').onclick = cerrar;
  document.getElementById('btnCodigoManual').onclick = manual;
  document.getElementById('codigoManual').addEventListener('keydown', function (e) { if (e.key === 'Enter') manual(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !caja.classList.contains('oculto')) cerrar(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && activo) cerrar(); });
  window.Escaner = { abrir: abrir, cerrar: cerrar };
})();
