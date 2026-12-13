# FotoRayosX · Mejora de imagen + metadatos

Web estática (HTML + CSS + JS). No necesita servidor, base de datos ni PHP: todo se procesa en el navegador del usuario.

## Publicar en tu hosting
1. Descomprime el ZIP.
2. Sube **todo el contenido** (incluido el archivo oculto `.htaccess`) a `public_html/` o a la carpeta del dominio/subdominio.
3. Activa el certificado SSL (HTTPS) en tu panel. Es necesario para instalar la app, para que funcione sin conexión y para el paso a Play Store.
4. Abre `https://tudominio.com` y prueba con una foto del móvil.

## Estructura
```
index.html          Página principal
css/styles.css      Estilos
js/app.js           Lógica de la app (mejora, comparador, resumen)
js/metadata.js      Lectura de metadatos y análisis binario
js/worker.js        Procesado de píxeles en segundo plano
js/exifr.full.umd.js Librería EXIF/GPS/IPTC/XMP/ICC (MIT)
manifest.json, sw.js PWA: instalable y funciona sin conexión
icons/              Iconos de la app
.htaccess           Fuerza HTTPS y tipos correctos (Apache)
```

## Qué hace
- **Mejora**: ampliación 2×/3×/4× por pasos, reducción de ruido que respeta bordes, nitidez sobre luminancia (sin halos de color), auto color/contraste opcional, exporta PNG/JPG/WebP. Comparador antes/después con zoom.
- **Metadatos**: archivo (formato real por firma, SHA-256), imagen (dimensiones, DPI, perfil ICC, submuestreo, calidad JPEG estimada, animación), cámara, ajustes de captura, GPS con mapa, autoría, edición, señales de IA (C2PA, DigitalSourceType, parámetros de Stable Diffusion en PNG), miniatura incrustada, paleta, histograma y estadísticas de color. Tabla completa con buscador y exportación JSON.

## Siguiente paso: Play Store
La web ya es una PWA, así que se puede empaquetar como app Android con **Trusted Web Activity** (Bubblewrap / PWABuilder) o con **Capacitor** desde VS Code + PowerShell.
