import { createCloudFederation, createDemoFederation, isDocumentScope, scopes, purposes, readFolio, requestWindow } from './federation-api.js';

const field = (id) => document.getElementById(id);
const institutionStatus = field('institution-status');
const holderStatus = field('holder-status');
const demoButton = field('federation-demo');
const dateLabel = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' });
let cloud = null;
let cloudContext = null;
let activeAccount = null;
let demo = null;
let revision = 0;
let institutionItem = null;
let holderItem = null;
let disclosure = null;
let displayedFile = null;
let listedDocuments = null;
let loadingInstitution = false;
let lastUpdate = 0;

export function connectFederation(db, files) {
  cloud = createCloudFederation(db, files);
}

export async function setFederationAccount(user) {
  activeAccount = user;
  cloudContext = null;
  if (!demo) resetWorkflow();
  renderMode();
  if (!cloud || !user) return;

  try {
    const context = await cloud.context(user);
    if (user !== activeAccount) return;
    cloudContext = context;
    renderMode();
  } catch {
    if (user === activeAccount && !demo) {
      field('federation-mode').textContent = 'No pudimos abrir la red. Revisa la conexión y vuelve a iniciar sesión.';
    }
  }
}

function actor() {
  return { api: demo ?? cloud, context: demo?.context ?? cloudContext, revision };
}

function sameFlow(job) {
  return job.revision === revision;
}

function setStatus(element, message = '', error = false) {
  element.textContent = message;
  element.classList.toggle('error', error);
}

function localError(error) {
  if (error.code === 'permission-denied') return 'El folio ya no está disponible para esta cuenta o venció la autorización.';
  if (error.code === 'unavailable') return 'La red no está disponible. Comprueba la conexión e inténtalo de nuevo.';
  return error.code ? 'No se pudo completar esta operación.' : error.message;
}

function resetWorkflow() {
  revision += 1;
  institutionItem = null;
  holderItem = null;
  disclosure = null;
  for (const form of field('federation-workflow').querySelectorAll('form')) form.reset();
  setStatus(institutionStatus);
  setStatus(holderStatus);
  renderInstitution();
  renderHolder();
}

function renderMode() {
  const status = field('federation-mode');
  const institution = field('federation-institution');
  const holder = field('federation-holder');
  const context = demo?.context ?? cloudContext;
  demoButton.setAttribute('aria-pressed', String(Boolean(demo)));
  demoButton.textContent = demo ? 'Salir de la demo' : 'Probar con datos ficticios';
  field('federation-workflow').hidden = !context;
  field('federation-login').hidden = Boolean(context || activeAccount);
  institution.hidden = !context?.organization;
  holder.hidden = !demo && Boolean(context?.organization);
  field('institution-name').textContent = context?.organization ?? '';
  field('federation-workflow').classList.toggle('federation-single', !demo);
  if (demo) {
    status.textContent = 'Demostración con una persona y un banco ficticios. El acceso vence en 45 segundos.';
  } else if (context?.organization) {
    status.textContent = 'Crea una solicitud para el trámite de la persona que estás atendiendo.';
  } else if (context) {
    status.textContent = 'Introduce el folio de la institución para revisar la solicitud y decidir qué compartes.';
  } else if (activeAccount) {
    status.textContent = 'Comprobando tu cuenta…';
  } else {
    status.textContent = 'Inicia sesión con tu cuenta para generar o autorizar una solicitud.';
  }
}

function labelFolio(folio) {
  return folio.match(/.{4}/g).join('-');
}

function valueText(value) {
  if (value === true) return 'Sí, tiene 18 años o más';
  if (value === false) return 'No tiene 18 años todavía';
  return String(value);
}

function clockText(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function stateOf(item, windowMs) {
  if (item.revokedAt) return 'revoked';
  if (item.approvedAt) return Date.now() < item.approvedAt + windowMs ? 'approved' : 'expired';
  return Date.now() < item.requestedAt + requestWindow ? 'pending' : 'expired';
}

function renderInstitution() {
  const item = institutionItem;
  const state = item ? stateOf(item, actor().api.accessWindow) : '';
  const result = field('institution-result');
  const documentRequest = isDocumentScope(item?.scope);
  const openButton = field('institution-open');
  field('institution-request').hidden = !item;
  if (state !== 'approved') disclosure = null;
  openButton.hidden = state !== 'approved' || Boolean(disclosure);
  openButton.textContent = documentRequest ? 'Consultar identificación autorizada' : 'Consultar dato autorizado';
  result.hidden = !disclosure;
  if (!item) {
    field('institution-folio').textContent = '';
    field('institution-state').textContent = '';
  } else {
    const descriptions = {
      pending: `Entregaste un folio para ${scopes[item.scope].toLowerCase()}. Esperando autorización del titular.`,
      approved: `El titular autorizó compartir ${scopes[item.scope].toLowerCase()}.`,
      revoked: documentRequest ? 'El titular revocó el acceso. La identificación ya no está disponible.' : 'El titular revocó el acceso. El dato ya no está disponible.',
      expired: 'El plazo terminó. Para volver a consultar, genera otro folio.',
    };
    field('institution-folio').textContent = labelFolio(item.folio);
    field('institution-state').textContent = descriptions[state];
  }
  const sample = disclosure?.sample;
  const file = disclosure?.file ?? null;
  field('institution-value').textContent = sample?.name ?? file?.name ?? (disclosure ? valueText(disclosure.value) : '');
  field('institution-issuer').textContent = !disclosure ? '' : documentRequest
    ? (sample ? 'Documento de demostración para cotejar con el expediente del banco.' : 'Copia aportada por el titular. Coteja su identidad y la vigencia con tus fuentes autorizadas.')
    : `Verificado por ${disclosure.issuer} el ${dateLabel.format(disclosure.verifiedAt)}.`;
  field('institution-reference').textContent = disclosure && documentRequest ? `Folio de esta consulta: ${labelFolio(item.folio)}` : '';
  field('institution-countdown').textContent = disclosure ? `Tiempo de acceso ${clockText(disclosure.approvedAt + actor().api.accessWindow - Date.now())}` : '';
  field('institution-sample').hidden = !sample;
  field('institution-sample-number').textContent = !sample ? '' : item.scope === 'passport' ? 'Referencia DEMO-PAS-01' : 'Referencia DEMO-IDE-01';
  if (file !== displayedFile) {
    displayedFile = file;
    if (file) renderPreviews('institution-preview', [{ name: file.name, getFile: () => file }], { inlineOnly: true });
    else clearPreview('institution-preview');
  }
}

function renderHolder() {
  const summary = holderItem;
  const item = summary?.item;
  const evidence = summary?.evidence;
  const windowMs = actor().api?.accessWindow ?? 0;
  const state = item ? stateOf(item, windowMs) : '';
  const pending = state === 'pending';
  const documentRequest = isDocumentScope(item?.scope);
  const documents = summary?.documents;
  const documentField = field('holder-document-field');
  const documentSelect = field('holder-document');
  if (documents !== listedDocuments) {
    listedDocuments = documents;
    documentSelect.replaceChildren(new Option('Elige un documento', ''), ...(documents ?? []).map((document) => new Option(document.name, document.id)));
  }
  documentField.hidden = !(pending && documentRequest && documents?.length);
  const usable = documentRequest ? Boolean(documents?.length) : Boolean(evidence?.validUntil >= Date.now() + windowMs);
  const reviewable = pending && usable;
  field('holder-request').hidden = !item;
  field('holder-disclosure').hidden = documentRequest || !(reviewable || summary?.mine);
  const approveButton = field('holder-approve');
  approveButton.hidden = !reviewable;
  approveButton.textContent = documentRequest ? 'Autorizar esta identificación' : 'Autorizar solo este dato';
  field('holder-decline').hidden = !pending;
  field('holder-revoke').hidden = !(state === 'approved' && summary?.mine);
  field('holder-institution').textContent = item?.organization ?? '';
  field('holder-purpose').textContent = item ? purposes[item.purpose] : '';
  field('holder-scope').textContent = item ? scopes[item.scope] : '';
  field('holder-value').textContent = evidence ? valueText(evidence.value) : '';
  field('holder-issuer').textContent = evidence ? `Verificado por ${evidence.issuer} el ${dateLabel.format(evidence.verifiedAt)}.` : '';
  const time = windowMs < 60_000 ? '45 segundos en esta demo' : '10 minutos';
  const subject = documentRequest ? 'la identificación que elijas' : 'este dato';
  const empty = documentRequest ? 'Primero guarda la identificación en tu bóveda.' : 'Tu cuenta necesita una acreditación vigente de este dato para poder compartirlo.';
  const text = {
    pending: usable ? `El permiso se limita a ${subject} durante ${time}.` : empty,
    approved: item?.openedAt ? 'La institución ya abrió la consulta. Aún puedes revocar el permiso.' : 'La consulta está autorizada. Puedes revocar el permiso mientras esté activo.',
    revoked: 'Revocaste el acceso de la institución.',
    expired: 'La solicitud o el permiso ya venció.',
  };
  field('holder-state').textContent = text[state] ?? '';
}

async function execute(status, button, operation) {
  const job = actor();
  if (!job.api || !job.context) return;
  setStatus(status);
  button.disabled = true;
  try {
    await operation(job);
  } catch (error) {
    if (sameFlow(job)) setStatus(status, localError(error), true);
  } finally {
    button.disabled = false;
  }
}

field('federation-login').addEventListener('click', () => {
  document.querySelector('[data-view="vault"]').click();
});
demoButton.addEventListener('click', () => {
  demo = demo ? null : createDemoFederation();
  resetWorkflow();
  renderMode();
});

field('institution-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const inputs = new FormData(event.currentTarget);
  execute(institutionStatus, event.submitter, async (job) => {
    const item = await job.api.create(job.context, inputs.get('scope'), inputs.get('purpose'));
    if (!sameFlow(job)) return;
    institutionItem = item;
    disclosure = null;
    renderInstitution();
    setStatus(institutionStatus, 'Folio generado. Compártelo con el titular.');
  });
});

field('institution-resume').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = new FormData(event.currentTarget).get('folio');
  execute(institutionStatus, event.submitter, async (job) => {
    const folio = readFolio(input);
    const item = await job.api.institutionRequest(job.context, folio);
    if (!sameFlow(job)) return;
    institutionItem = item;
    disclosure = null;
    renderInstitution();
  });
});

field('institution-copy').addEventListener('click', (event) => {
  const folio = institutionItem?.folio;
  if (!folio) return;
  execute(institutionStatus, event.currentTarget, async (job) => {
    if (demo) field('holder-form').elements.folio.value = labelFolio(folio);
    try {
      await navigator.clipboard.writeText(labelFolio(folio));
      if (sameFlow(job)) setStatus(institutionStatus, 'Folio copiado.');
    } catch {
      if (sameFlow(job)) setStatus(institutionStatus, `Folio ${labelFolio(folio)}.`);
    }
  });
});

field('holder-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = new FormData(event.currentTarget).get('folio');
  holderItem = null;
  renderHolder();
  execute(holderStatus, event.submitter, async (job) => {
    const folio = readFolio(input);
    const item = await job.api.holderRequest(job.context, folio);
    if (!sameFlow(job)) return;
    holderItem = item;
    renderHolder();
  });
});

field('holder-approve').addEventListener('click', (event) => {
  const selected = holderItem;
  if (!selected) return;
  execute(holderStatus, event.currentTarget, async (job) => {
    const item = await job.api.approve(job.context, selected, field('holder-document').value);
    if (!sameFlow(job) || holderItem?.item.folio !== selected.item.folio) return;
    holderItem = item;
    renderHolder();
    if (demo && institutionItem?.folio === item.item.folio) {
      institutionItem = { ...item.item };
      renderInstitution();
    }
    setStatus(holderStatus, isDocumentScope(selected.item.scope) ? 'Autorizaste únicamente el documento que elegiste.' : 'Solo se autorizó el dato que revisaste.');
  });
});

field('holder-decline').addEventListener('click', () => {
  holderItem = null;
  field('holder-form').reset();
  renderHolder();
  setStatus(holderStatus, 'Cerraste la solicitud sin compartir datos.');
});

field('holder-revoke').addEventListener('click', (event) => {
  const folio = holderItem?.item.folio;
  if (!folio) return;
  execute(holderStatus, event.currentTarget, async (job) => {
    const item = await job.api.revoke(job.context, folio);
    if (!sameFlow(job) || holderItem?.item.folio !== folio) return;
    holderItem = item;
    renderHolder();
    if (demo && institutionItem?.folio === folio) {
      institutionItem = { ...item.item };
      renderInstitution();
    }
  });
});

field('institution-open').addEventListener('click', (event) => {
  const folio = institutionItem?.folio;
  if (!folio) return;
  execute(institutionStatus, event.currentTarget, async (job) => {
    const result = await job.api.open(job.context, folio);
    if (!sameFlow(job) || institutionItem?.folio !== folio) return;
    disclosure = result;
    renderInstitution();
    if (demo && holderItem?.item.folio === folio) {
      holderItem.item.openedAt = Date.now();
      renderHolder();
    }
  });
});

async function refreshInstitution() {
  const job = actor();
  const folio = institutionItem?.folio;
  if (loadingInstitution || !folio || !job.context) return;
  loadingInstitution = true;
  lastUpdate = Date.now();
  try {
    const item = await job.api.institutionRequest(job.context, folio);
    if (!sameFlow(job) || institutionItem?.folio !== folio) return;
    institutionItem = item;
  } catch {
    if (sameFlow(job) && institutionItem?.folio === folio) {
      disclosure = null;
      setStatus(institutionStatus, 'Conexión interrumpida. Recupera la solicitud para consultar de nuevo.', true);
    }
  } finally {
    loadingInstitution = false;
    if (sameFlow(job)) renderInstitution();
  }
}

setInterval(() => {
  if (disclosure?.file && field('federation').hidden) {
    disclosure = null;
    renderInstitution();
  }
  if (field('federation').hidden) return;
  renderInstitution();
  renderHolder();
  if (!demo && institutionItem && Date.now() - lastUpdate > 4000) {
    const state = stateOf(institutionItem, accessWindowForCurrentAccount());
    if (state === 'approved' || state === 'pending') refreshInstitution();
  }
}, 850);

function accessWindowForCurrentAccount() {
  return actor().api?.accessWindow ?? 0;
}

renderMode();
