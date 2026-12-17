/* FotoRayosX · Configuración
 * API_URL: dirección del backend de "IA en servidor" (por ejemplo https://fotorayosx-api.onrender.com).
 * Mientras esté vacía, la opción aparece como "Próximamente".
 * Contrato: POST {API_URL}/api/mejorar  (multipart: image, scale)  → responde la imagen mejorada.
 * Cabecera opcional X-Cupo-Restante: mejoras disponibles hoy.
 */
window.FOTORAYOSX_CONFIG = {
  API_URL: ''
};
