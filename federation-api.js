export const scopes = {
  passport: 'Pasaporte',
  nationalId: 'Credencial de identidad (INE u otra)',
  adult: 'Mayoría de edad (18 años o más)',
  municipality: 'Municipio de residencia',
  address: 'Domicilio comprobado',
};

export const purposes = {
  bankIdentity: 'Acreditar identidad ante el banco',
  identity: 'Verificar identidad para un trámite',
  replacement: 'Apoyar la reposición de una identificación',
  address: 'Comprobar domicilio',
};

export function isDocumentScope(scope) {
  return scope === 'passport' || scope === 'nationalId';
}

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

  const vaultDocument = (uid, documentId) => files.doc(db, 'vaults', uid, 'documents', documentId);

  async function openSharedDocument(disclosure) {
    const reference = vaultDocument(disclosure.holderUid, disclosure.documentId);
    const { name, type, size, chunks } = (await files.getDoc(reference)).data() ?? {};
    if (!Number.isInteger(chunks) || chunks < 1 || chunks > 15) throw new Error('El documento ya no está disponible.');
    const parts = await Promise.all(Array.from({ length: chunks }, (_, index) =>
      files.getDoc(files.doc(reference, 'parts', String(index).padStart(2, '0')))
    ));
    const bytes = parts.map((part) => part.data()?.bytes.toUint8Array());
    if (bytes.some((part) => !part) || bytes.reduce((sum, part) => sum + part.length, 0) !== size) {
      throw new Error('El documento está incompleto.');
    }
    return new File(bytes, name, { type });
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
      const documentScope = isDocumentScope(item.scope);
      const profile = documentScope ? null : await data('verifiedIdentities', context.user.uid);
      let mine = false;
      if (item.approvedAt) {
        const consent = await data('verificationConsents', folio);
        mine = consent?.holderUid === context.user.uid;
      }
      if (documentScope) {
        const documents = item.approvedAt ? [] : (await files.getDocs(files.query(
          files.collection(db, 'vaults', context.user.uid, 'documents'), files.orderBy('createdAt', 'desc')
        ))).docs.map((snapshot) => ({ id: snapshot.id, name: snapshot.data().name, type: snapshot.data().type }));
        return { item, mine, documents };
      }
      return { item, mine, evidence: readEvidence(profile?.claims?.[item.scope]), rawEvidence: profile?.claims?.[item.scope] };
    },
    async approve(context, { item, rawEvidence, documents }, documentId) {
      const { folio, scope } = item;
      const batch = files.writeBatch(db);
      batch.update(doc('verificationRequests', folio), { approvedAt: files.serverTimestamp() });
      batch.set(doc('verificationConsents', folio), { holderUid: context.user.uid });
      if (isDocumentScope(scope)) {
        if (!documents.some((document) => document.id === documentId)) throw new Error('Elige el documento que quieres compartir.');
        batch.set(files.doc(vaultDocument(context.user.uid, documentId), 'grants', item.institutionUid), { folio });
        batch.set(doc('verificationDisclosures', folio), {
          scope, holderUid: context.user.uid, documentId, approvedAt: files.serverTimestamp(),
        });
      } else {
        batch.set(doc('verificationDisclosures', folio), {
          scope, value: rawEvidence.value, issuer: rawEvidence.issuer,
          verifiedAt: rawEvidence.verifiedAt, approvedAt: files.serverTimestamp(),
        });
      }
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
      if (isDocumentScope(disclosure.scope)) {
        const file = await openSharedDocument(disclosure);
        const current = await this.institutionRequest(context, folio);
        if (current.revokedAt || Date.now() >= current.approvedAt + accessWindow) throw new Error('El permiso de consulta terminó.');
        return { scope: disclosure.scope, file, approvedAt: current.approvedAt };
      }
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
  const context = { user: { uid: 'demo-institution' }, organization: 'Banco de prueba' };
  const values = { adult: true, municipality: 'Municipio de Ejemplo', address: 'Calle de Ejemplo 120, Municipio de Ejemplo' };
  const demoDocuments = {
    passport: { id: 'demo-passport', name: 'Pasaporte ficticio' },
    nationalId: { id: 'demo-national-id', name: 'Credencial ficticia' },
  };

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
      const item = { folio, institutionUid: context.user.uid, organization: context.organization, scope, purpose, requestedAt: Date.now(), approvedAt: null, revokedAt: null, openedAt: null };
      records.set(folio, item);
      return { ...item };
    },
    async institutionRequest(_context, folio) {
      return { ...record(folio) };
    },
    async holderRequest(_context, folio) {
      const item = record(folio);
      if (isDocumentScope(item.scope)) {
        return { item: { ...item }, mine: Boolean(item.approvedAt), documents: item.approvedAt ? [] : [demoDocuments[item.scope]] };
      }
      return { item: { ...item }, mine: Boolean(item.approvedAt), evidence: evidence(item.scope) };
    },
    async approve(_context, { item }, documentId) {
      const current = record(item.folio);
      if (current.approvedAt || Date.now() >= current.requestedAt + requestWindow) throw new Error('La solicitud ya se resolvió o venció.');
      if (isDocumentScope(current.scope) && demoDocuments[current.scope].id !== documentId) throw new Error('Elige el documento que quieres compartir.');
      current.approvedAt = Date.now();
      return this.holderRequest(context, current.folio);
    },
    async open(_context, folio) {
      const item = record(folio);
      if (!active(item)) throw new Error('El acceso aún no está autorizado o ya terminó.');
      item.openedAt ??= Date.now();
      if (isDocumentScope(item.scope)) {
        return { scope: item.scope, sample: demoDocuments[item.scope], approvedAt: item.approvedAt };
      }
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
