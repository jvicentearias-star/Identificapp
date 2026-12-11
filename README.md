# Identificapp

Identifícate sin documentos físicos. Identificapp permite guardar copias de tus identificaciones en una bóveda privada y verlas desde otro equipo después de un robo, extravío o daño.

## Probar la app

Abre una terminal en la carpeta del proyecto y ejecuta:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Abre [Identificapp en localhost](http://127.0.0.1:8765/). La bóveda usa Firebase Authentication y Cloud Firestore. El respaldo portátil y el lector de constancias funcionan en el navegador.

## Mi bóveda

1. Crea una cuenta con correo y una contraseña de al menos 15 caracteres. Usa una frase que puedas recordar.
2. Confirma tu correo desde el enlace que recibas e inicia sesión.
3. Agrega tus documentos. La bóveda acepta PDF, JPG o PNG de hasta 6 MB por archivo.
4. Desde otro equipo, inicia sesión con el mismo correo y contraseña. En **Mis documentos**, pulsa **Ver** y cierra sesión al terminar.

La sesión se guarda solo en memoria. Las reglas de Firestore limitan el acceso a la cuenta que guardó los archivos y exigen un correo confirmado. Si olvidas la contraseña, puedes recuperar el acceso mediante un enlace enviado a tu correo.

## Red Federada de Verificación

1. La institución habilitada elige un dato y un motivo. Su folio dura 15 minutos y permite abrir una solicitud sin buscar a nadie por nombre.
2. El titular entra con correo y contraseña desde otro navegador, introduce el folio y revisa quién solicita el dato y cuál se compartirá.
3. Al consentir, la institución puede consultar únicamente el dato indicado durante 10 minutos. El titular puede revocar ese permiso antes de que venza.

En **Red Federada de Verificación**, pulsa **Probar con datos ficticios** para recorrer ambos papeles en la misma pantalla. En la demo, el acceso vence en 45 segundos y los cambios se borran al salir.

### Instituciones y atributos acreditados

En la instancia en línea, un administrador habilita la cuenta de cada institución en `verifiedInstitutions/<uid>` con `active` y `name`. Las cuentas de titulares tienen un registro `verifiedIdentities/<uid>` solo después de que un emisor confiable valida la evidencia. El registro contiene el mapa `claims`. Cada entrada (`adult`, `municipality` o `address`) contiene `value`, `issuer`, `verifiedAt` y `validUntil`. Usa fechas de Firestore. `adult` es un booleano y puede acreditar que la persona tiene o no 18 años o más. La vigencia que decida el emisor debe contemplar si ese resultado puede cambiar.

Las reglas solo permiten que el titular lea sus atributos. La institución puede leer el dato exacto que recibió por consentimiento hasta que expire o se revoque el permiso. La comparación biométrica, la revisión asistida y la incorporación de emisores reales se configuran fuera de esta versión.

## Respaldo portátil y constancia de prueba

1. En **Respaldo en archivo**, elige **Crear respaldo de ejemplo** para ver un documento ficticio. Descarga el archivo `.identificapp` y guarda su clave `IDA-…` aparte.
2. En otro navegador, abre **Abrir archivo**, selecciona el archivo cifrado e introduce la clave. La copia recuperada aparece en la vista previa.
3. En **Verificar constancia**, elige **Probar con un ejemplo** para comprobar la firma del emisor de prueba y la coincidencia del documento.

El respaldo portátil se cifra en el navegador con AES-GCM de 256 bits. La constancia del ejemplo está firmada con la clave de un emisor ficticio. La aceptación de una copia personal depende de quien la solicita.

## Configurar una instancia

Registra una app web de Firebase, agrega su configuración pública a `firebase-config.js`, habilita correo y contraseña en Authentication y crea una base estándar de Cloud Firestore. Aplica la política de contraseña mínima de 15 caracteres. Publica las reglas, índices y archivos web juntos:

```sh
node build.mjs
firebase deploy --project ID_DEL_PROYECTO --only firestore,hosting
```

El repositorio incluye el código y el ejemplo ficticio. Usa documentos de prueba hasta comprobar que dos cuentas distintas quedan aisladas.
