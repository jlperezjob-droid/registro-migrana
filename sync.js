/*
 * Sincronización por familias (Firebase: Auth con Google o email + Firestore con caché sin conexión).
 * Si firebase-config.js no tiene configuración, la app funciona solo en el móvil.
 *
 * Estructura en Firestore (las reglas están en firestore.rules):
 *   usuarios/{uid}                        → { familia, pendiente, nombre, email, consentimiento }
 *   codigos/{CODIGO}                      → { familia }
 *   familias/{fid}                        → { nombre, codigo, admins[], miembros[], perfiles{uid:{nombre,email}} }
 *   familias/{fid}/solicitudes/{uid}      → { nombre, email, estado: pendiente|aprobada|rechazada, at }
 *   familias/{fid}/meds|doses|days/{id}   → datos del registro
 *   familias/{fid}/config/app             → { patientName, trackPeriod, trackImpact }
 *   familias/{fid}/config/midas-{id}      → cuestionario MIDAS rellenado a mano { date, a[5], total, grade }
 */
const cfg = window.FIREBASE_CONFIG;
const announce = () => window.dispatchEvent(new Event('regsync-ready'));

if (!cfg || !cfg.apiKey) {
  window.RegSync = { enabled: false };
  announce();
} else {
  start().catch((e) => { console.error(e); window.RegSync = { enabled: false, error: e }; announce(); });
}

async function start() {
  // Firebase solo se descarga si hay configuración
  const {
    initializeApp, initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver,
    signInWithEmailAndPassword, signOut, onAuthStateChanged, updateProfile, connectAuthEmulator,
    GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, deleteUser,
    initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
    collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, getDocs, getDoc, writeBatch,
    arrayUnion, arrayRemove, deleteField, connectFirestoreEmulator
  } = await import('./vendor/firebase.js');

  // En Firebase Hosting, el dominio de acceso debe ser el mismo desde el que se sirve la app
  // (así el inicio de sesión con Google funciona también en iPhone con la app instalada).
  const conf = Object.assign({}, cfg);
  if (/\.firebaseapp\.com$|\.web\.app$/.test(location.hostname)) conf.authDomain = location.hostname;

  const app = initializeApp(conf);
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver
  });
  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true
    });
  } catch (e) {
    db = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });
  }
  if (cfg.emulator) { // solo para pruebas locales
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const rows = (snap) => snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  // La colección config tiene el documento «app» y un documento «midas-ID» por cada cuestionario MIDAS manual
  const splitConfig = (list) => {
    const config = {}, midas = [];
    list.forEach((r) => {
      if (r.id === 'app') { Object.assign(config, r); delete config.id; }
      else if (r.id.indexOf('midas-') === 0) midas.push(Object.assign({}, r, { id: r.id.slice(6) }));
    });
    return { config, midas };
  };
  const strip = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.id; return c; };
  const DATA = ['meds', 'doses', 'days', 'config'];
  // Se sincronizan el año anterior y el actual (suficiente para la app y el informe anual)
  const cutoff = () => { const y = new Date().getFullYear() - 1; return { ms: new Date(y, 0, 1).getTime(), key: y + '-01-01' }; };
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const newCode = () => { const a = new Uint32Array(6); crypto.getRandomValues(a); return Array.from(a, (n) => CODE_CHARS[n % CODE_CHARS.length]).join(''); };
  const uid = () => auth.currentUser && auth.currentUser.uid;
  const fam = (fid) => doc(db, 'familias', fid);
  const sub = (fid, col, id) => doc(db, 'familias', fid, col, id);
  let unsub = [];
  let reqUnsub = null;

  async function commitAll(ops) {
    for (let i = 0; i < ops.length; i += 400) {
      const b = writeBatch(db);
      ops.slice(i, i + 400).forEach((o) => (o[0] === 'del' ? b.delete(o[1]) : b.set(o[1], o[2])));
      await b.commit();
    }
    return ops.length;
  }

  const api = {
    enabled: true,
    familia: null,          // id de la familia en la que se está sincronizando
    onEvent: null,
    emit(kind, data) { if (api.onEvent) api.onEvent(kind, data); },

    /* ---------- Sesión ---------- */
    ready() {
      // Si se volvió de un inicio de sesión con redirección, recoger el resultado
      getRedirectResult(auth).catch((e) => api.emit('auth-error', e));
      onAuthStateChanged(auth, (u) => {
        api.stop();
        api.emit('auth', u ? { uid: u.uid, email: u.email, displayName: u.displayName } : null);
      });
    },
    signIn: (email, pass) => signInWithEmailAndPassword(auth, email, pass),
    // Google: con la app instalada (Android o iPhone) se va a Google en la misma pantalla y se vuelve
    // (redirección); en el navegador, ventana emergente.
    async signInGoogle() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const installed = window.navigator.standalone === true ||
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
      if (installed) return signInWithRedirect(auth, provider);
      try {
        return await signInWithPopup(auth, provider);
      } catch (e) {
        if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
          return signInWithRedirect(auth, provider);
        }
        throw e;
      }
    },
    signOut: () => { api.stop(); return signOut(auth); },

    /* ---------- Usuario ---------- */
    async getUser() { const s = await getDoc(doc(db, 'usuarios', uid())); return s.exists() ? s.data() : null; },
    setUser: (patch) => setDoc(doc(db, 'usuarios', uid()), patch, { merge: true }),
    async setName(name, fid) {
      await updateProfile(auth.currentUser, { displayName: name });
      await api.setUser({ nombre: name });
      if (fid) await updateDoc(fam(fid), { ['perfiles.' + uid()]: { nombre: name, email: auth.currentUser.email || '' } });
    },

    /* ---------- Familias ---------- */
    async getFamily(fid) { const s = await getDoc(fam(fid)); return s.exists() ? Object.assign({ id: fid }, s.data()) : null; },
    async createFamily(nombre, perfil) {
      const me = uid();
      const ref = doc(collection(db, 'familias'));
      for (let intento = 0; intento < 4; intento++) {
        const code = newCode();
        try {
          const b = writeBatch(db);
          b.set(ref, { nombre, codigo: code, admins: [me], miembros: [me], perfiles: { [me]: perfil }, creada: Date.now() });
          b.set(doc(db, 'codigos', code), { familia: ref.id });
          b.set(doc(db, 'usuarios', me), { familia: ref.id, pendiente: null }, { merge: true });
          await b.commit();
          return Object.assign({ id: ref.id }, { nombre, codigo: code, admins: [me], miembros: [me], perfiles: { [me]: perfil } });
        } catch (e) {
          if (e.code !== 'permission-denied' || intento === 3) throw e; // código repetido: probar otro
        }
      }
      return null;
    },
    async findCode(code) {
      const s = await getDoc(doc(db, 'codigos', code.toUpperCase().replace(/[^A-Z0-9]/g, '')));
      return s.exists() ? s.data().familia : null;
    },
    async requestJoin(fid, perfil) {
      await setDoc(sub(fid, 'solicitudes', uid()), Object.assign({ estado: 'pendiente', at: Date.now() }, perfil));
      await api.setUser({ pendiente: fid });
    },
    watchRequest(fid, cb) {
      if (reqUnsub) reqUnsub();
      reqUnsub = onSnapshot(sub(fid, 'solicitudes', uid()), (s) => cb(s.exists() ? s.data() : null), (e) => cb(null, e));
    },
    async finishRequest(fid, joined) {
      if (reqUnsub) { reqUnsub(); reqUnsub = null; }
      await deleteDoc(sub(fid, 'solicitudes', uid())).catch(() => {});
      await api.setUser(joined ? { familia: fid, pendiente: null } : { pendiente: null });
    },
    async approve(fid, who, perfil) {
      const b = writeBatch(db);
      b.update(fam(fid), { miembros: arrayUnion(who), ['perfiles.' + who]: perfil });
      b.update(sub(fid, 'solicitudes', who), { estado: 'aprobada' });
      await b.commit();
    },
    reject: (fid, who) => updateDoc(sub(fid, 'solicitudes', who), { estado: 'rechazada' }),
    removeMember: (fid, who) => updateDoc(fam(fid), { miembros: arrayRemove(who), admins: arrayRemove(who), ['perfiles.' + who]: deleteField() }),
    setAdmin: (fid, who, on) => updateDoc(fam(fid), { admins: on ? arrayUnion(who) : arrayRemove(who) }),
    async changeCode(fid, oldCode) {
      for (let intento = 0; intento < 4; intento++) {
        const code = newCode();
        try {
          const b = writeBatch(db);
          b.set(doc(db, 'codigos', code), { familia: fid });
          if (oldCode) b.delete(doc(db, 'codigos', oldCode));
          b.update(fam(fid), { codigo: code });
          await b.commit();
          return code;
        } catch (e) { if (intento === 3) throw e; }
      }
      return null;
    },
    async leaveFamily(fid) {
      const me = uid();
      await updateDoc(fam(fid), { miembros: arrayRemove(me), admins: arrayRemove(me), ['perfiles.' + me]: deleteField() });
      await api.setUser({ familia: null });
    },
    /** Borra la familia y todos sus datos (solo administradores). */
    async deleteFamily(fid, code) {
      api.stop();
      const ops = [];
      for (const col of DATA.concat(['solicitudes'])) {
        const snap = await getDocs(collection(db, 'familias', fid, col));
        snap.docs.forEach((d) => ops.push(['del', d.ref]));
      }
      await commitAll(ops);
      const b = writeBatch(db);
      if (code) b.delete(doc(db, 'codigos', code));
      b.delete(fam(fid));
      await b.commit();
      await api.setUser({ familia: null });
    },
    /** Borra el perfil del usuario y su cuenta de acceso. */
    async deleteAccount() {
      await deleteDoc(doc(db, 'usuarios', uid()));
      await deleteUser(auth.currentUser);
    },

    /* ---------- Datos del registro de la familia ---------- */
    // merge: solo se escriben los campos dados (así dos móviles que cambian cosas distintas de un mismo día no se pisan)
    put: (col, id, data, merge) => (merge ? setDoc(sub(api.familia, col, id), data, { merge: true }) : setDoc(sub(api.familia, col, id), data)),
    del: (col, id) => deleteDoc(sub(api.familia, col, id)),
    async fetchAll(fid) {
      const c = cutoff();
      const [m, d, dy, cf] = await Promise.all([
        getDocs(collection(db, 'familias', fid, 'meds')),
        getDocs(query(collection(db, 'familias', fid, 'doses'), where('t', '>=', c.ms))),
        getDocs(query(collection(db, 'familias', fid, 'days'), where('date', '>=', c.key))),
        getDocs(collection(db, 'familias', fid, 'config'))
      ]);
      const cfg2 = splitConfig(rows(cf));
      return { meds: rows(m), doses: rows(d), days: rows(dy), config: Object.keys(cfg2.config).length ? cfg2.config : null, midas: cfg2.midas };
    },
    async uploadAll(fid, data) {
      const ops = [];
      (data.meds || []).forEach((m) => ops.push(['set', sub(fid, 'meds', m.id), strip(m)]));
      (data.doses || []).forEach((d) => ops.push(['set', sub(fid, 'doses', d.id), strip(d)]));
      Object.keys(data.days || {}).forEach((k) => ops.push(['set', sub(fid, 'days', k), Object.assign(strip(data.days[k]), { date: k })]));
      (data.midas || []).forEach((m) => ops.push(['set', sub(fid, 'config', 'midas-' + m.id), strip(m)]));
      if (data.config) ops.push(['set', sub(fid, 'config', 'app'), strip(data.config)]);
      return commitAll(ops);
    },
    listen(fid) {
      api.stop();
      api.familia = fid;
      const c = cutoff();
      const err = (e) => api.emit('error', e);
      unsub.push(onSnapshot(fam(fid), (s) => api.emit('familia', s.exists() ? Object.assign({ id: fid }, s.data()) : null),
        (e) => api.emit('familia-error', e)));
      unsub.push(onSnapshot(collection(db, 'familias', fid, 'solicitudes'), (s) => api.emit('solicitudes', rows(s)), () => {}));
      unsub.push(onSnapshot(collection(db, 'familias', fid, 'meds'), (s) => api.emit('meds', rows(s)), err));
      unsub.push(onSnapshot(query(collection(db, 'familias', fid, 'doses'), where('t', '>=', c.ms)), (s) => api.emit('doses', rows(s)), err));
      unsub.push(onSnapshot(query(collection(db, 'familias', fid, 'days'), where('date', '>=', c.key)), (s) => api.emit('days', rows(s)), err));
      unsub.push(onSnapshot(collection(db, 'familias', fid, 'config'), (s) => {
        const c = splitConfig(rows(s));
        api.emit('config', c.config);
        api.emit('midas', c.midas);
      }, err));
    },
    stop() { unsub.forEach((u) => u()); unsub = []; api.familia = null; }
  };
  window.RegSync = api;
  announce();
}
