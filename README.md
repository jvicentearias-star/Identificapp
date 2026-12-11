# Identificapp

Identifícate sin documentos físicos. Identificapp permite guardar copias cifradas de tus identificaciones y recuperarlas desde otro equipo después de un robo, extravío o daño.

## Probar la app

Abre una terminal en la carpeta del proyecto y ejecuta:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Abre [Identificapp en localhost](http://127.0.0.1:8765/). La app también se puede servir como sitio estático por HTTPS. Basta con publicar `index.html`, `styles.css`, `app.js` y `demo.js` juntos.

1. En **Preparar respaldo**, elige **Crear respaldo de ejemplo** para ver un documento ficticio. Descarga el archivo `.identificapp` y guarda su clave `IDA-…` aparte.
2. En otro navegador, abre **Recuperar documentos**, selecciona el archivo cifrado e introduce la clave. La copia recuperada aparece en la vista previa.
3. En **Verificar constancia**, elige **Probar con un ejemplo** para comprobar la firma del emisor de prueba y la coincidencia del documento.

## Alcance

El navegador cifra el archivo con AES-GCM de 256 bits. Puedes usar una clave aleatoria por respaldo o elegir una frase personal de al menos 15 caracteres. La app procesa los documentos localmente y cada usuario guarda el archivo cifrado donde pueda recuperarlo.

La constancia del ejemplo está firmada con una clave de prueba. La aceptación de una copia personal depende de quien la solicita. El repositorio incluye solo el código y el ejemplo ficticio.

La experiencia objetivo es una bóveda en línea. La persona cargaría sus documentos por adelantado y recuperaría el acceso desde otro equipo, incluso si perdió el celular. Este prototipo usa archivos cifrados portables para demostrar la recuperación.
