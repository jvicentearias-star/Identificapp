// Ejemplo ficticio. El lector incorpora únicamente la clave pública.
const demo = {
  "document": "IDENTIFICAPP — DOCUMENTO DE PRUEBA\n\nNombre ficticio: Ana Viajera\nDocumento de muestra: copia simulada de identificación\nFolio ficticio: DEMO-001\n\nEste archivo se creó para el hackatón y carece de validez oficial.\n",
  "name": "identificacion-ficticia.txt",
  "credential": {
    "payload": "{\"version\":1,\"issuer\":\"identificapp-demo\",\"subject\":\"Ana Viajera\",\"document\":\"Identificación ficticia\",\"reference\":\"DEMO-001\",\"sha256\":\"4f6eb61a73d79223f3fcffe0c60f6c2f6b87e3f24889af4adf27f95798088581\"}",
    "signature": "47YQeynWdaN3Z5l5PWgnTSyKYMYfqdHXKsBRy7DPGNNvQrINqr9rae9q6cRnbwzkyUvnRjuqsTlk25aO96qirg"
  },
  "publicKey": {
    "key_ops": [
      "verify"
    ],
    "ext": true,
    "kty": "EC",
    "x": "mcLhzmcgwlLFUNNU9V7sm2TW3b9hHJzFvK9zhlLDim0",
    "y": "1U1rsTTK-Ag2VUUMoq97JhS6sUp6cjoyrsP1xd9O6oE",
    "crv": "P-256"
  }
};
