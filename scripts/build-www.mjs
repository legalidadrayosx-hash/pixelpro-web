// Copia la web a la carpeta www/ que usa Capacitor para la app Android
import { cpSync, rmSync, mkdirSync } from 'node:fs';
const files = ['index.html', 'manifest.json', 'sw.js', 'css', 'js', 'icons', 'models'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of files) cpSync(f, `www/${f}`, { recursive: true });
console.log('www/ lista');
