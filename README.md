# Inventario Laboratorio de Ciencias

App instalable (en Android, iPhone y computador) para el inventario del Laboratorio de Ciencias del Colegio Concepción Linares.

- **Escanear QR con la cámara** desde la misma app (también lee las etiquetas antiguas).
- **Mini foto de cada material** para reconocerlo fácilmente.
- **Funciona sin internet**: guarda una copia del inventario en el teléfono. Los préstamos, devoluciones, fotos y ediciones hechas sin conexión se suben solos a la planilla cuando vuelve internet.
- Préstamos con fecha de devolución (los atrasados aparecen en rojo), etiquetas QR para imprimir, administración de ítems.

La información sigue guardada en la **planilla de Google** de siempre. La app es gratis: se publica con GitHub Pages.

## Cómo está armada

```
Teléfono (app instalable, esta carpeta)  ⇄  Apps Script de la planilla (apps-script/)  ⇄  Google Sheet
```

| Carpeta / archivo | Qué es |
|---|---|
| `index.html`, `css/`, `js/` | La app. `js/config.js` tiene las direcciones del servidor. |
| `sw.js` | Guarda la app en el teléfono para abrir sin internet. **Subir `VERSION` cada vez que se cambie la app.** |
| `apps-script/Codigo.gs` | Servidor que va dentro de la planilla (Extensiones › Apps Script). |
| `apps-script/Configuracion.ejemplo.gs` | Modelo del archivo `Configuracion.gs` (administradores, dominio, etc.). |
| `pruebas/` | Servidor de prueba que simula la planilla y prueba automática de la app. |
| `vendor/` | Librerías incluidas: [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0) y [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT). |

## Puesta en marcha

1. **En la planilla** (Extensiones › Apps Script):
   - Reemplazar el contenido de `Código.gs` por `apps-script/Codigo.gs`.
   - Crear un archivo `Configuracion.gs` a partir de `apps-script/Configuracion.ejemplo.gs` con los correos reales.
   - Dejar `Index.html` (la app antigua) como está.
2. **Implementar**:
   - Implementación existente (la app antigua, solo cuentas del colegio): *Gestionar implementaciones › Editar › Versión: nueva*. Su URL va en `LOGIN_URL`.
   - Implementación nueva *Aplicación web*: **Ejecutar como: Yo**, **Quién tiene acceso: Cualquier persona**. Su URL va en `API_URL`.
3. Poner ambas URLs en `js/config.js`, subir `VERSION` en `sw.js` y publicar (GitHub Pages, rama `main`, carpeta raíz).

### ¿Cómo se identifica cada profesor?

La primera vez, la app abre la implementación antigua (que exige la cuenta del colegio) con `?vincular=1`. Esa página genera un **código de conexión** personal y vuelve a la app con él. Desde ahí, cada cambio queda registrado con el correo de la persona. Los códigos se guardan en las *Propiedades del script*; el menú **🔬 Inventario › Desconectar a todos los teléfonos** los borra.

### Nuevas pestañas en la planilla (se crean solas)

- **Fotos**: una miniatura (texto) por ítem.
- **Sincronización**: registro de cada cambio recibido desde la app (evita que un cambio se aplique dos veces).

## Probar en el computador

```bash
# planilla.json: {"Inventario": [[encabezados], [fila], ...], "Préstamos": [...], "Historial": [...], "Listas": [...]}
node pruebas/servidor-prueba.js planilla.json 8765
node pruebas/prueba-app.js /tmp     # requiere Playwright
```
