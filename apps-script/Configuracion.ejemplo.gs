/**
 * CONFIGURACIÓN DEL INVENTARIO
 *
 * En Apps Script este archivo se llama "Configuracion.gs".
 * Es lo único que normalmente hay que cambiar.
 * (Este es un ejemplo: los correos reales van solo en la planilla del colegio.)
 */

// Correos con permiso total (agregar, editar y dar de baja ítems).
const ADMINISTRADORES = [
  'administrador1@micolegio.cl',
  'administrador2@micolegio.cl',
];

// Solo las cuentas de este dominio pueden conectarse a la app.
const DOMINIO_COLEGIO = 'micolegio.cl';

// ¿Pueden TODOS los profesores registrar préstamos y devoluciones?
const PROFESORES_PUEDEN_PRESTAR = true;

// ¿Pueden TODOS los profesores tomar la foto de un material? (false = solo administradores)
const PROFESORES_PUEDEN_SUBIR_FOTOS = true;

// Días de préstamo por defecto (se puede cambiar en cada préstamo).
const DIAS_PRESTAMO_POR_DEFECTO = 1;

const NOMBRE_COLEGIO = 'Mi Colegio';
const NOMBRE_APP = 'Inventario Laboratorio de Ciencias';

// Dirección de la app nueva (la que se instala en el teléfono).
const URL_APP = 'https://usuario.github.io/inventario-laboratorio/';
