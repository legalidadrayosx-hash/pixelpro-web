# FotoRayosX · App Android (Play Store)

Proyecto Capacitor 8, igual que Orientador Jurídico.
- Paquete: `com.legalidadrayosx.fotorayosx`
- Versión: 1.0.0 (versionCode 1)
- Los archivos web están en la raíz; `npm run build` los copia a `www/` para la app.

## 1. Abrir en Visual Studio Code (PowerShell)
```powershell
cd $HOME\Documents
git clone https://github.com/legalidadrayosx-hash/pixelpro-web.git fotorayosx
cd fotorayosx
code .
```
(O descomprime el ZIP y abre la carpeta con VS Code.)

## 2. Instalar y preparar (terminal de VS Code: Ctrl + ñ)
```powershell
npm install
npm run build
npx cap sync android
```

## 3. Probar en tu celular (opcional)
Conecta el celular por USB con la depuración USB activada:
```powershell
npx cap run android
```

## 4. Crear la llave de firma (solo UNA vez; guárdala para siempre)
```powershell
cd android
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v -keystore fotorayosx-release.jks -alias fotorayosx -keyalg RSA -keysize 2048 -validity 10000
```
Luego copia `keystore.properties.ejemplo` como `keystore.properties` y escribe tu clave.
Haz copia de `fotorayosx-release.jks` y de la clave en un lugar seguro (Drive, USB).
Sin ellas no podrás publicar actualizaciones.

## 5. Generar el archivo para Play Store (.aab)
```powershell
cd android
.\gradlew.bat bundleRelease
```
El archivo queda en `android\app\build\outputs\bundle\release\app-release.aab`.

## 6. Cada actualización
Sube `versionCode` (2, 3, 4…) y `versionName` en `android/app/build.gradle`, y repite los pasos 2 y 5.
