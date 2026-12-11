import { firebaseConfig } from './firebase-config.js';
import { connectFederation, setFederationAccount } from './federation.js';

const status = document.getElementById('vault-status');

if (firebaseConfig) {
  startVault().catch(() => {
    status.textContent = 'No se pudo conectar la bóveda. Recarga la página para intentarlo de nuevo.';
    status.classList.add('error');
  });
} else {
  status.textContent = 'La bóveda en línea se activará cuando esté conectado el servicio de cuentas y almacenamiento.';
}

async function startVault() {
  const sdk = 'https://www.gstatic.com/firebasejs/13.4.0';
  const [firebase, accounts, files] = await Promise.all([
    import(`${sdk}/firebase-app.js`),
    import(`${sdk}/firebase-auth.js`),
    import(`${sdk}/firebase-firestore-lite.js`),
  ]);
  const app = firebase.initializeApp(firebaseConfig);
  const auth = accounts.initializeAuth(app, { persistence: accounts.inMemoryPersistence });
  const db = files.getFirestore(app);
  connectFederation(db, files);
  const limitBytes = 6_000_000;
  const partSize = 420_000;
  const loginForm = byId('vault-login');
  const uploadForm = byId('vault-upload');
  const documentList = byId('vault-documents');
  const resetButton = byId('vault-reset-password');
  let activeUser = null;
  let listRevision = 0;
  let previewRevision = 0;
  let timeoutId;

  const messageFor = {
    'auth/invalid-credential': 'El correo o la contraseña no coinciden.',
    'auth/invalid-email': 'Revisa el correo electrónico.',
    'auth/user-disabled': 'Esta cuenta está desactivada.',
    'auth/email-already-in-use': 'Ya existe una cuenta con ese correo. Inicia sesión o recupera tu contraseña.',
    'auth/weak-password': 'Elige una frase de al menos 15 caracteres.',
    'auth/password-does-not-meet-requirements': 'La contraseña debe tener al menos 15 caracteres.',
    'auth/too-many-requests': 'Se hicieron demasiados intentos. Espera unos minutos.',
    'auth/network-request-failed': 'Sin conexión con el servidor. Intenta de nuevo.',
    'auth/operation-not-allowed': 'El inicio de sesión por correo aún no está habilitado.',
    'permission-denied': 'Tu cuenta no tiene permiso para esta operación. Confirma tu correo o inicia sesión de nuevo.',
    'resource-exhausted': 'Se alcanzó un límite del servicio. Intenta nuevamente más tarde.',
    'unavailable': 'La bóveda no está disponible temporalmente. Intenta de nuevo.',
  };

  function showError(error) {
    showStatus(status, messageFor[error?.code] ?? 'No se pudo completar la operación. Intenta de nuevo.', true);
  }

  function sameAccount(user) {
    return Boolean(user && activeUser === user && auth.currentUser?.uid === user.uid);
  }

  function documents(user) {
    return files.collection(db, 'vaults', user.uid, 'documents');
  }

  function lockPreview() {
    previewRevision += 1;
    clearPreview('vault-preview');
  }

  function lockScreen() {
    activeUser = null;
    setFederationAccount(null);
    listRevision += 1;
    clearTimeout(timeoutId);
    lockPreview();
    byId('vault-account').hidden = true;
    byId('vault-email').textContent = '';
    byId('vault-empty').hidden = true;
    documentList.replaceChildren();
    uploadForm.reset();
  }

  function refreshTimeout() {
    if (!activeUser) return;
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => endSession('La sesión se cerró por inactividad.').catch(showError), 10 * 60 * 1000);
  }

  async function endSession(message) {
    lockScreen();
    await accounts.signOut(auth);
    showStatus(status, message);
  }

  function addButton(label, className, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await action(); }
      catch (error) { if (activeUser) showError(error); }
      finally { button.disabled = false; }
    });
    return button;
  }

  function partId(index) {
    return String(index).padStart(2, '0');
  }

  async function openDocument(user, snapshot) {
    const version = ++previewRevision;
    const data = snapshot.data();
    showStatus(status, 'Abriendo documento…');
    const parts = await files.getDocs(files.collection(snapshot.ref, 'parts'));
    if (!sameAccount(user) || version !== previewRevision || byId('vault').hidden) return;
    const byPart = new Map(parts.docs.map((part) => [part.id, part.data().bytes.toUint8Array()]));
    const body = Array.from({ length: data.chunks }, (_, i) => byPart.get(partId(i)));
    if (body.some((part) => !part) || body.reduce((sum, part) => sum + part.length, 0) !== data.size) {
      showStatus(status, 'El documento está incompleto. Actualiza la lista y vuelve a intentarlo.', true);
      return;
    }
    const file = new File(body, data.name, { type: data.type });
    renderPreviews('vault-preview', [{ name: file.name, getFile: () => file }]);
    showStatus(status, 'Documento abierto.');
    byId('vault-preview').scrollIntoView({ block: 'nearest' });
  }

  async function removeDocument(user, snapshot) {
    if (!window.confirm('¿Eliminar este documento de tu bóveda?')) return;
    const parts = await files.getDocs(files.collection(snapshot.ref, 'parts'));
    if (!sameAccount(user)) return;
    const batch = files.writeBatch(db);
    for (const part of parts.docs) batch.delete(part.ref);
    batch.delete(snapshot.ref);
    await batch.commit();
    if (!sameAccount(user)) return;
    lockPreview();
    await refreshDocuments(user);
    if (sameAccount(user)) showStatus(status, 'Documento eliminado.');
  }

  async function refreshDocuments(user) {
    const version = ++listRevision;
    const query = files.query(documents(user), files.orderBy('createdAt', 'desc'));
    const result = await files.getDocs(query);
    if (!sameAccount(user) || version !== listRevision) return;
    documentList.replaceChildren(...result.docs.map((snapshot) => {
      const row = document.createElement('li');
      row.className = 'vault-file';
      const title = document.createElement('strong');
      title.textContent = snapshot.data().name;
      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.append(
        addButton('Ver', 'secondary', () => openDocument(user, snapshot)),
        addButton('Eliminar', 'quiet', () => removeDocument(user, snapshot)),
      );
      row.append(title, actions);
      return row;
    }));
    byId('vault-empty').hidden = !result.empty;
  }

  async function uploadFile(user, file, type) {
    const data = new Uint8Array(await file.arrayBuffer());
    if (!sameAccount(user)) return;
    const reference = files.doc(documents(user));
    const chunks = Math.ceil(data.length / partSize);
    const batch = files.writeBatch(db);
    batch.set(reference, {
      name: downloadName(file.name), type, size: data.length, chunks, createdAt: files.serverTimestamp(),
    });
    for (let index = 0; index < chunks; index += 1) {
      const portion = data.subarray(index * partSize, (index + 1) * partSize);
      batch.set(files.doc(reference, 'parts', partId(index)), { bytes: files.Bytes.fromUint8Array(portion) });
    }
    await batch.commit();
  }

  accounts.onAuthStateChanged(auth, (user) => {
    if (!user?.emailVerified) {
      lockScreen();
      loginForm.hidden = false;
      return;
    }
    activeUser = user;
    setFederationAccount(user);
    signInView(user);
    refreshTimeout();
    refreshDocuments(user).catch((error) => { if (sameAccount(user)) showError(error); });
  });

  function signInView(user) {
    loginForm.reset();
    loginForm.hidden = true;
    byId('vault-account').hidden = false;
    byId('vault-email').textContent = user.email ?? '';
    showStatus(status, '');
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const inputs = new FormData(loginForm);
    const email = inputs.get('email').trim();
    const password = inputs.get('password');
    loginForm.elements.password.value = '';
    const signingUp = event.submitter?.value === 'signup';
    if (signingUp && [...password].length < 15) {
      showStatus(status, 'Elige una frase de al menos 15 caracteres.', true);
      return;
    }
    const buttons = [...loginForm.querySelectorAll('button')];
    for (const button of buttons) button.disabled = true;
    showStatus(status, signingUp ? 'Creando cuenta…' : 'Iniciando sesión…');
    try {
      const credential = signingUp
        ? await accounts.createUserWithEmailAndPassword(auth, email, password)
        : await accounts.signInWithEmailAndPassword(auth, email, password);
      if (signingUp) {
        try { await accounts.sendEmailVerification(credential.user); }
        finally { await accounts.signOut(auth); }
        showStatus(status, 'Confirma tu correo desde el mensaje que te enviamos y después inicia sesión.');
      } else if (!credential.user.emailVerified) {
        try { await accounts.sendEmailVerification(credential.user); }
        finally { await accounts.signOut(auth); }
        showStatus(status, 'Te reenviamos el mensaje de confirmación. Abre el enlace y vuelve a iniciar sesión.');
      }
    } catch (error) {
      showError(error);
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  });

  resetButton.addEventListener('click', async () => {
    const field = loginForm.elements.email;
    if (!field.reportValidity()) return;
    resetButton.disabled = true;
    try {
      await accounts.sendPasswordResetEmail(auth, field.value.trim());
      showStatus(status, 'Si existe una cuenta con ese correo, recibirás un enlace para cambiar tu contraseña.');
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        showStatus(status, 'Si existe una cuenta con ese correo, recibirás un enlace para cambiar tu contraseña.');
      } else showError(error);
    } finally {
      resetButton.disabled = false;
    }
  });

  uploadForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const user = activeUser;
    if (!sameAccount(user)) return;
    const selected = [...byId('vault-files').files];
    if (!selected.length || selected.length > 8 || selected.some((file) => !file.size || file.size > limitBytes)) {
      showStatus(status, 'Selecciona entre 1 y 8 documentos de hasta 6 MB cada uno.', true);
      return;
    }
    const button = event.submitter;
    button.disabled = true;
    try {
      const types = await Promise.all(selected.map(previewType));
      if (!sameAccount(user)) return;
      if (types.some((type) => !['application/pdf', 'image/jpeg', 'image/png'].includes(type))) {
        showStatus(status, 'Selecciona archivos PDF, JPG o PNG legibles.', true);
        return;
      }
      let completed = 0;
      for (const [index, file] of selected.entries()) {
        if (!sameAccount(user)) return;
        showStatus(status, `Guardando documento ${index + 1} de ${selected.length}…`);
        try {
          await uploadFile(user, file, types[index]);
          completed += 1;
        } catch (error) {
          if (sameAccount(user) && completed) {
            await refreshDocuments(user);
            showStatus(status, `Se guardaron ${completed} de ${selected.length}. Puedes volver a seleccionar los archivos pendientes.`, true);
            return;
          }
          throw error;
        }
      }
      if (!sameAccount(user)) return;
      uploadForm.reset();
      await refreshDocuments(user);
      if (sameAccount(user)) showStatus(status, 'Tus documentos se guardaron en la bóveda.');
    } catch (error) {
      if (sameAccount(user)) showError(error);
    } finally {
      button.disabled = false;
    }
  });

  byId('vault-refresh').addEventListener('click', () => {
    const user = activeUser;
    if (sameAccount(user)) refreshDocuments(user).catch(showError);
  });
  byId('vault-sign-out').addEventListener('click', () => endSession('Sesión cerrada.').catch(showError));
  for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, refreshTimeout);
  window.addEventListener('pagehide', lockScreen);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) endSession('Inicia sesión para volver a abrir tu bóveda.').catch(showError);
  });
  showStatus(status, '');
}
