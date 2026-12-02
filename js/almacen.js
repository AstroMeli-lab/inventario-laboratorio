/* Almacenamiento local (IndexedDB): guarda el inventario, las fotos y los cambios pendientes
   para que la app funcione sin internet. */
(function () {
  var NOMBRE = 'inventario-lab', TABLA = 'kv';
  var abierta = null;

  function abrir() {
    if (abierta) return abierta;
    abierta = new Promise(function (ok, mal) {
      var r = indexedDB.open(NOMBRE, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(TABLA); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { mal(r.error); };
    });
    return abierta;
  }

  function tx(modo, fn) {
    return abrir().then(function (db) {
      return new Promise(function (ok, mal) {
        var t = db.transaction(TABLA, modo), s = t.objectStore(TABLA), res;
        res = fn(s);
        t.oncomplete = function () { ok(res && 'result' in res ? res.result : res); };
        t.onerror = function () { mal(t.error); };
        t.onabort = function () { mal(t.error); };
      });
    });
  }

  window.Almacen = {
    leer: function (k) { return tx('readonly', function (s) { return s.get(k); }); },
    guardar: function (k, v) { return tx('readwrite', function (s) { s.put(v, k); }); },
    borrar: function (k) { return tx('readwrite', function (s) { s.delete(k); }); },
    /** Devuelve { clave: valor } de todas las claves que empiezan con el prefijo. */
    leerPrefijo: function (pref) {
      return abrir().then(function (db) {
        return new Promise(function (ok, mal) {
          var out = {}, t = db.transaction(TABLA, 'readonly');
          var rango = IDBKeyRange.bound(pref, pref + '￿');
          var c = t.objectStore(TABLA).openCursor(rango);
          c.onsuccess = function () {
            var cur = c.result;
            if (cur) { out[String(cur.key).slice(pref.length)] = cur.value; cur.continue(); }
          };
          t.oncomplete = function () { ok(out); };
          t.onerror = function () { mal(t.error); };
        });
      });
    },
    vaciar: function () { return tx('readwrite', function (s) { s.clear(); }); },
  };
})();
