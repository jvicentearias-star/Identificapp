export const scopes = {
  adult: 'Mayoría de edad (18 años o más)',
  municipality: 'Municipio de residencia',
  address: 'Domicilio comprobado',
};

export const purposes = {
  identity: 'Verificar identidad para un trámite',
  replacement: 'Apoyar la reposición de una identificación',
  address: 'Comprobar domicilio',
};

export const requestWindow = 15 * 60 * 1000;
export const accessWindow = 10 * 60 * 1000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const folioPattern = /^[A-HJ-NP-Z2-9]{12}$/;

export function readFolio(value) {
  const folio = value.toUpperCase().replace(/[\s-]/g, '');
  if (!folioPattern.test(folio)) throw new Error('Revisa el folio de 12 caracteres que te dio la institución.');
  return folio;
}

function newFolio() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => alphabet[byte & 31]).join('');
}

function toMillis(value) {
  return value?.toMillis() ?? null;
}

function timedRequest(folio, data) {
  return {
    ...data, folio, requestedAt: toMillis(data.requestedAt), approvedAt: toMillis(data.approvedAt),
    revokedAt: toMillis(data.revokedAt), openedAt: toMillis(data.openedAt),
  };
}

function readEvidence(evidence) {
  return evidence ? { ...evidence, verifiedAt: toMillis(evidence.verifiedAt), validUntil: toMillis(evidence.validUntil) } : null;
}

export function createCloudFederation(db, files) {
  const doc = (name, key) => files.doc(db, name, key);
  const data = async (name, key) => (await files.getDoc(doc(name, key))).data();

  async function request(folio) {
    const item = await data('verificationRequests', folio);
    if (!item) throw new Error('No encontramos una solicitud vigente con ese folio.');
    return timedRequest(folio, item);
  }

  return {
    accessWindow,
    async context(user) {
      const registered = await data('verifiedInstitutions', user.uid);
      return { user, organization: registered?.active === true ? registered.name : '' };
    },
    async create(context, scope, purpose) {
      const folio = newFolio();
      await files.setDoc(doc('verificationRequests', folio), {
        institutionUid: context.user.uid, organization: context.organization, scope, purpose,
        requestedAt: files.serverTimestamp(), approvedAt: null, revokedAt: null, openedAt: null,
      });
      return request(folio);
    },
    async institutionRequest(context, folio) {
      const item = await request(folio);
      if (item.institutionUid !== context.user.uid) throw new Error('El folio no pertenece a tu institución.');
      return item;
    },
    async holderRequest(context, folio) {
      const item = await request(folio);
      const profile = await data('verifiedIdentities', context.user.uid);
      let mine = false;
      if (item.approvedAt) {
        const consent = await data('verificationConsents', folio);
        mine = consent?.holderUid === context.user.uid;
      }
      return { item, mine, evidence: readEvidence(profile?.claims?.[item.scope]), rawEvidence: profile?.claims?.[item.scope] };
    },
    async approve(context, { item, rawEvidence }) {
      const { folio, scope } = item;
      const batch = files.writeBatch(db);
      batch.update(doc('verificationRequests', folio), { approvedAt: files.serverTimestamp() });
      batch.set(doc('verificationConsents', folio), { holderUid: context.user.uid });
      batch.set(doc('verificationDisclosures', folio), {
        scope, value: rawEvidence.value, issuer: rawEvidence.issuer,
        verifiedAt: rawEvidence.verifiedAt, approvedAt: files.serverTimestamp(),
      });
      await batch.commit();
      return this.holderRequest(context, folio);
    },
    async open(context, folio) {
      let item = await this.institutionRequest(context, folio);
      if (!item.openedAt) {
        try {
          await files.updateDoc(doc('verificationRequests', folio), { openedAt: files.serverTimestamp() });
        } catch (error) {
          if (error.code !== 'permission-denied') throw error;
          item = await this.institutionRequest(context, folio);
          if (!item.openedAt || item.revokedAt) throw error;
        }
      }
      const disclosure = await data('verificationDisclosures', folio);
      if (!disclosure) throw new Error('La consulta no está disponible.');
      return { ...disclosure, verifiedAt: toMillis(disclosure.verifiedAt), approvedAt: toMillis(disclosure.approvedAt) };
    },
    async revoke(context, folio) {
      await files.updateDoc(doc('verificationRequests', folio), { revokedAt: files.serverTimestamp() });
      return this.holderRequest(context, folio);
    },
  };
}

export function createDemoFederation() {
  const records = new Map();
  const windowMs = 45_000;
  const context = { user: { uid: 'demo-institution' }, organization: 'Institución de prueba' };
  const values = { adult: true, municipality: 'Municipio de Ejemplo', address: 'Calle de Ejemplo 120, Municipio de Ejemplo' };

  function record(folio) {
    const item = records.get(folio);
    if (!item) throw new Error('No encontramos ese folio en esta demostración.');
    return item;
  }

  function evidence(scope) {
    return { value: values[scope], issuer: 'Emisor ficticio', verifiedAt: Date.now(), validUntil: Date.now() + requestWindow };
  }

  function active(item) {
    return item.approvedAt && !item.revokedAt && Date.now() < item.approvedAt + windowMs;
  }

  return {
    context, accessWindow: windowMs,
    async create(_context, scope, purpose) {
      const folio = newFolio();
      const item = { folio, organization: context.organization, scope, purpose, requestedAt: Date.now(), approvedAt: null, revokedAt: null, openedAt: null };
      records.set(folio, item);
      return { ...item };
    },
    async institutionRequest(_context, folio) {
      return { ...record(folio) };
    },
    async holderRequest(_context, folio) {
      const item = record(folio);
      return { item: { ...item }, mine: Boolean(item.approvedAt), evidence: evidence(item.scope) };
    },
    async approve(_context, { item }) {
      const current = record(item.folio);
      if (current.approvedAt || Date.now() >= current.requestedAt + requestWindow) throw new Error('La solicitud ya se resolvió o venció.');
      current.approvedAt = Date.now();
      return this.holderRequest(context, current.folio);
    },
    async open(_context, folio) {
      const item = record(folio);
      if (!active(item)) throw new Error('El acceso aún no está autorizado o ya terminó.');
      item.openedAt ??= Date.now();
      return { ...evidence(item.scope), scope: item.scope, approvedAt: item.approvedAt };
    },
    async revoke(_context, folio) {
      const item = record(folio);
      if (!active(item)) throw new Error('El acceso ya terminó.');
      item.revokedAt = Date.now();
      return this.holderRequest(context, folio);
    },
  };
}
