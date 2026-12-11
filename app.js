const byId = (id) => document.getElementById(id);
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const maxDocs = 8;
const maxBytes = 24_000_000;
const maxBackupBytes = 44_000_000;
const vaultContext = (version) => textEncoder.encode(`Identificapp respaldo v${version}`);
const phraseIterations = 600_000;
const acceptedFile = /\.(pdf|jpe?g|png)$/i;
const viewButtons = [...document.querySelectorAll('[data-view]')];
let prepared = null;
let viewVersion = 0;
let previewUrl = null;
let previewVersion = 0;

function showStatus(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle('error', error);
}

function toBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toBase64Url(bytes) {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  return fromBase64(value.replace(/-/g, '+').replace(/_/g, '/'));
}

function requireCrypto() {
  if (!window.crypto?.subtle) throw new Error('Abre Identificapp en HTTPS o en localhost para usar el cifrado.');
}

function normalizePhrase(value) {
  return value.trim().normalize('NFC');
}

async function phraseKey(phrase, salt, use) {
  const material = await crypto.subtle.importKey('raw', textEncoder.encode(phrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: phraseIterations, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, [use],
  );
}

function download(content, name) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadName(value) {
  return value.replace(/[\\/<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_').slice(0, 180) || 'documento';
}

function releasePreview() {
  previewVersion += 1;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}

function clearPreview(id) {
  const panel = byId(id);
  if (!panel.hidden) releasePreview();
  panel.replaceChildren();
  panel.hidden = true;
}

async function previewType(file) {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if ([0x25, 0x50, 0x44, 0x46, 0x2d].every((byte, index) => header[index] === byte)) return 'application/pdf';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => header[index] === byte)) return 'image/png';
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
  return file.type === 'text/plain' ? 'text/plain' : null;
}

function renderPreviews(panelId, entries, { inlineOnly = false } = {}) {
  clearPreview(panelId);
  if (!entries.length) return;

  const panel = byId(panelId);
  const heading = document.createElement('h3');
  heading.textContent = 'Vista previa';
  const name = document.createElement('p');
  name.className = 'hint preview-name';
  const header = document.createElement('div');
  header.className = 'preview-head';
  header.append(heading, name);
  const choices = document.createElement('div');
  choices.className = 'preview-choices';
  const media = document.createElement('div');
  panel.append(header, choices, media);
  panel.hidden = false;

  async function show(entry, selectedIndex) {
    releasePreview();
    const version = previewVersion;
    name.textContent = entry.name;
    media.textContent = 'Abriendo vista previa…';
    for (const [index, button] of [...choices.children].entries()) {
      button.setAttribute('aria-pressed', String(index === selectedIndex));
    }
    try {
      const file = entry.getFile();
      const type = await previewType(file);
      if (version !== previewVersion) return;
      if (!type) throw new Error();

      if (type === 'text/plain') {
        const text = await file.text();
        if (version !== previewVersion) return;
        const sample = document.createElement('pre');
        sample.className = 'preview-text';
        sample.textContent = text;
        media.replaceChildren(sample);
        return;
      }

      previewUrl = URL.createObjectURL(file.slice(0, file.size, type));
      if (type === 'application/pdf') {
        const open = document.createElement('a');
        open.href = previewUrl;
        open.target = '_blank';
        open.rel = 'noopener noreferrer';
        open.textContent = 'Abrir PDF en otra pestaña';
        const frame = document.createElement('iframe');
        frame.className = 'preview-pdf';
        frame.title = `Vista previa de ${entry.name}`;
        frame.src = inlineOnly ? `${previewUrl}#toolbar=0` : previewUrl;
        media.replaceChildren(...(inlineOnly ? [frame] : [open, frame]));
      } else {
        const image = document.createElement('img');
        image.className = 'preview-image';
        image.alt = `Vista previa de ${entry.name}`;
        image.addEventListener('error', () => {
          if (version === previewVersion) media.textContent = 'No pudimos abrir esta imagen.';
        });
        image.src = previewUrl;
        media.replaceChildren(image);
      }
    } catch {
      if (version === previewVersion) media.textContent = 'No pudimos mostrar este archivo. Revisa que sea un PDF, JPG o PNG legible.';
    }
  }

  if (entries.length > 1) {
    for (const [index, entry] of entries.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = entry.name;
      button.addEventListener('click', () => show(entry, index));
      choices.append(button);
    }
  } else {
    choices.hidden = true;
  }
  show(entries[0], 0);
}

function clearPrepared() {
  prepared = null;
  byId('export-key').value = '';
  byId('bundle').hidden = true;
}

function clearRecovered() {
  clearPreview('recovered-preview');
  byId('recovery-key').value = '';
  byId('recovered-files').replaceChildren();
  byId('recovered-contact').textContent = '';
  byId('restored').hidden = true;
}

function setView(id) {
  viewVersion += 1;
  clearPrepared();
  clearPreview('selected-preview');
  clearRecovered();
  clearPreview('vault-preview');
  for (const form of document.querySelectorAll('form')) form.reset();
  for (const status of document.querySelectorAll('.status')) showStatus(status, '');
  byId('verification').hidden = true;
  for (const button of viewButtons) {
    const active = button.dataset.view === id;
    button.setAttribute('aria-pressed', String(active));
    byId(button.dataset.view).hidden = !active;
  }
}

for (const button of viewButtons) {
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-pressed') !== 'true') setView(button.dataset.view);
  });
}

function demoFile() {
  return new File([demo.document], demo.name, { type: 'text/plain' });
}

async function createBackup(files, contact, isDemo = false, phrase = '') {
  const status = byId('prepare-status');
  const buttons = [byId('create'), byId('create-demo')];
  const currentView = viewVersion;
  showStatus(status, 'Creando respaldo…');
  for (const button of buttons) button.disabled = true;

  try {
    requireCrypto();
    if (phrase && [...phrase].length < 15) throw new Error('Elige una frase de acceso con al menos 15 caracteres.');
    if (!files.length || files.length > maxDocs || files.some((file) => !file.size)) {
      throw new Error('Selecciona entre 1 y 8 documentos con contenido.');
    }
    if (!isDemo && files.some((file) => !acceptedFile.test(file.name))) {
      throw new Error('Selecciona archivos PDF, JPG o PNG.');
    }
    if (files.reduce((total, file) => total + file.size, 0) > maxBytes) {
      throw new Error('Reduce el tamaño de los archivos. El límite total es de 24 MB.');
    }
    const documents = await Promise.all(files.map(async (file) => ({
      name: file.name,
      data: toBase64(new Uint8Array(await file.arrayBuffer())),
    })));
    const version = phrase ? 2 : 1;
    const salt = phrase ? crypto.getRandomValues(new Uint8Array(16)) : null;
    const rawKey = phrase ? null : crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = phrase
      ? await phraseKey(phrase, salt, 'encrypt')
      : await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
    const cleartext = textEncoder.encode(JSON.stringify({ documents, contact, demo: isDemo }));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: vaultContext(version) }, key, cleartext);
    if (currentView !== viewVersion) return;

    prepared = {
      version,
      ...(salt && { salt: toBase64Url(salt) }),
      iv: toBase64Url(iv),
      ciphertext: toBase64(new Uint8Array(ciphertext)),
    };
    byId('export-key').value = rawKey ? `IDA-${toBase64Url(rawKey)}` : '';
    byId('generated-key').hidden = Boolean(phrase);
    byId('copy-key').hidden = Boolean(phrase);
    byId('personal-key').hidden = !phrase;
    byId('bundle').hidden = false;
    byId('prepare-form').reset();
    showStatus(status, phrase
      ? 'El respaldo está listo. Descárgalo y recuerda la frase de acceso.'
      : 'El respaldo está listo. Guarda el archivo y la clave por separado.');
  } catch (error) {
    if (currentView === viewVersion) showStatus(status, error.message || 'Intenta crear el respaldo de nuevo.', true);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

byId('prepare-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  createBackup([...byId('documents').files], data.get('contact').trim(), false, normalizePhrase(data.get('phrase')));
});
byId('documents').addEventListener('change', (event) => {
  const files = [...event.currentTarget.files];
  viewVersion += 1;
  clearPrepared();
  clearPreview('selected-preview');
  const status = byId('prepare-status');
  if (files.length > maxDocs || files.reduce((total, file) => total + file.size, 0) > maxBytes) {
    showStatus(status, 'Selecciona hasta 8 documentos con un tamaño total de 24 MB.', true);
    return;
  }
  showStatus(status, '');
  renderPreviews('selected-preview', files.map((file) => ({ name: file.name, getFile: () => file })));
});
byId('create-demo').addEventListener('click', () => {
  const sample = demoFile();
  renderPreviews('selected-preview', [{ name: sample.name, getFile: () => sample }]);
  createBackup([sample], 'Contacto ficticio: familia de Ana Viajera', true);
});
byId('download-bundle').addEventListener('click', () => {
  if (prepared) download(JSON.stringify(prepared), 'respaldo-de-identidad.identificapp');
});
byId('copy-key').addEventListener('click', async () => {
  const field = byId('export-key');
  try {
    await navigator.clipboard.writeText(field.value);
    showStatus(byId('prepare-status'), 'Clave copiada. Guárdala en un lugar separado del archivo.');
  } catch {
    field.focus();
    field.select();
    showStatus(byId('prepare-status'), 'Seleccionamos la clave para que puedas copiarla.');
  }
});
byId('hide-key').addEventListener('click', () => {
  clearPrepared();
  clearPreview('selected-preview');
  showStatus(byId('prepare-status'), 'Respaldo cerrado en el navegador.');
  byId('create').focus();
});

async function openBackup(file, recoveryKey) {
  requireCrypto();
  if (file.size > maxBackupBytes) throw new Error('El respaldo supera el tamaño permitido.');
  let data;
  try {
    data = JSON.parse(await file.text());
    if (![1, 2].includes(data?.version) || !/^[A-Za-z0-9_-]{16}$/.test(data.iv) || typeof data.ciphertext !== 'string') throw new Error();
    if (data.version === 2 && !/^[A-Za-z0-9_-]{22}$/.test(data.salt)) throw new Error();
  } catch {
    throw new Error('Selecciona un archivo .identificapp válido.');
  }
  if (data.version === 1 && !/^IDA-[A-Za-z0-9_-]{43}$/.test(recoveryKey)) {
    throw new Error('Este respaldo requiere la clave generada que comienza con IDA-.');
  }

  let payload;
  try {
    const key = data.version === 2
      ? await phraseKey(normalizePhrase(recoveryKey), fromBase64Url(data.salt), 'decrypt')
      : await crypto.subtle.importKey('raw', fromBase64Url(recoveryKey.slice(4)), 'AES-GCM', false, ['decrypt']);
    const iv = fromBase64Url(data.iv);
    const cleartext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: vaultContext(data.version) }, key, fromBase64(data.ciphertext),
    );
    payload = JSON.parse(textDecoder.decode(cleartext));
  } catch {
    throw new Error('La frase o clave no coincide, o el archivo fue alterado.');
  }
  if (!Array.isArray(payload?.documents) || !payload.documents.length || payload.documents.length > maxDocs ||
      typeof payload.contact !== 'string' || payload.contact.length > 180 ||
      payload.documents.some((item) => typeof item?.name !== 'string' || typeof item?.data !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) || item.data.length % 4 !== 0)) {
    throw new Error('No se pudieron leer los documentos del respaldo.');
  }
  return payload;
}

function showRestored(payload) {
  const files = byId('recovered-files');
  for (const item of payload.documents) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const kind = document.createElement('span');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = `Descargar ${downloadName(item.name)}`;
    button.addEventListener('click', () => download(fromBase64(item.data), downloadName(item.name)));
    kind.textContent = payload.demo === true ? 'Documento ficticio' : 'Copia personal';
    kind.className = 'hint file-kind';
    row.append(button, kind);
    files.append(row);
  }
  const contact = byId('recovered-contact');
  contact.hidden = !payload.contact;
  contact.textContent = payload.contact ? `Contacto de emergencia: ${payload.contact}` : '';
  byId('restored').hidden = false;
  const entries = payload.documents.map((item) => ({
    name: downloadName(item.name),
    getFile: () => new File([fromBase64(item.data)], downloadName(item.name), {
      type: payload.demo === true && item.name === demo.name ? 'text/plain' : '',
    }),
  }));
  renderPreviews('recovered-preview', entries);
}

byId('recover-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = byId('recover-status');
  const button = byId('unlock');
  const key = byId('recovery-key').value.trim();
  const file = byId('backup-file').files[0];
  const currentView = viewVersion;
  clearRecovered();
  button.disabled = true;
  showStatus(status, 'Abriendo respaldo…');
  try {
    const payload = await openBackup(file, key);
    if (currentView !== viewVersion) return;
    showRestored(payload);
    event.target.reset();
    showStatus(status, 'Respaldo abierto. Cierra el respaldo cuando termines.');
  } catch (error) {
    if (currentView === viewVersion) showStatus(status, error.message, true);
  } finally {
    button.disabled = false;
  }
});
byId('lock').addEventListener('click', () => {
  clearRecovered();
  byId('recover-form').reset();
  showStatus(byId('recover-status'), 'Respaldo cerrado. Si descargaste documentos en este equipo, elimina esas copias cuando termines.');
  byId('backup-file').focus();
});

async function verifyDocument(credential, file) {
  requireCrypto();
  if (typeof credential?.payload !== 'string' || credential.payload.length > 3000 ||
      typeof credential?.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(credential.signature)) {
    throw new Error('La constancia no tiene el formato de prueba esperado.');
  }
  const key = await crypto.subtle.importKey('jwk', demo.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(credential.signature), textEncoder.encode(credential.payload),
  );
  if (!valid) throw new Error('La firma es inválida para el emisor de prueba.');
  const payload = JSON.parse(credential.payload);
  if (payload.issuer !== 'identificapp-demo' || payload.version !== 1) throw new Error('Emisor o versión desconocidos.');
  if (file.size > maxBytes) throw new Error('El documento asociado supera los 24 MB.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== payload.sha256) throw new Error('La firma es válida, pero el archivo no coincide con el documento firmado.');
  return payload;
}

async function showVerification(loadCredential, file) {
  const result = byId('verification');
  const currentView = viewVersion;
  const buttons = [byId('verify-submit'), byId('verify-demo')];
  for (const button of buttons) button.disabled = true;
  result.hidden = false;
  showStatus(result, 'Verificando…');
  try {
    const payload = await verifyDocument(await loadCredential(), file);
    if (currentView === viewVersion) {
      showStatus(result, `Firma válida y documento coincidente. ${payload.subject} · ${payload.document} · ${payload.reference}. Emisor: Identificapp (prueba).`);
    }
  } catch (error) {
    if (currentView === viewVersion) showStatus(result, error.message, true);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

byId('verify-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const credentialFile = byId('credential-file').files[0];
  showVerification(async () => {
    if (credentialFile.size > 8000) throw new Error('El archivo de constancia supera el tamaño permitido.');
    try { return JSON.parse(await credentialFile.text()); }
    catch { throw new Error('Selecciona una constancia JSON válida.'); }
  }, byId('proof-file').files[0]);
});
byId('verify-demo').addEventListener('click', () => showVerification(() => demo.credential, demoFile()));
byId('demo-credential').addEventListener('click', () => download(JSON.stringify(demo.credential, null, 2), 'constancia-de-prueba.json'));
byId('demo-document').addEventListener('click', () => download(demo.document, demo.name));
window.addEventListener('pagehide', () => {
  viewVersion += 1;
  clearPrepared();
  clearPreview('selected-preview');
  clearRecovered();
  for (const form of document.querySelectorAll('form')) form.reset();
});
