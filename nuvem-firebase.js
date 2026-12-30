/* ligação com o Firebase: login Google + banco Firestore. O resto do sistema só conhece esta interface. */
(() => {
  const V = "12.9.0", CDN = `https://www.gstatic.com/firebasejs/${V}/`;
  let A, F, auth, db;
  window.Servidor = {
    async iniciar(aoMudarUsuario) {
      const [app, a, f] = await Promise.all([import(CDN + "firebase-app.js"), import(CDN + "firebase-auth.js"), import(CDN + "firebase-firestore.js")]);
      A = a; F = f;
      const ap = app.initializeApp(window.FIREBASE_CONFIG);
      auth = A.getAuth(ap); auth.languageCode = "pt-BR"; db = F.getFirestore(ap);
      A.onAuthStateChanged(auth, u => aoMudarUsuario(u ? { email: (u.email || "").toLowerCase(), nome: u.displayName || u.email } : null));
    },
    entrar() { const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" }); return A.signInWithPopup(auth, p); },
    sair: () => A.signOut(auth),
    async ler(col, id) { const s = await F.getDoc(F.doc(db, col, id)); return s.exists() ? s.data() : null; },
    // aviso a cada mudança: [[id, documento | null]]
    ouvir(col, cb, erro) {
      return F.onSnapshot(F.collection(db, col), s => cb(s.docChanges().map(c => [c.doc.id, c.type === "removed" ? null : c.doc.data()])), erro);
    },
    // tudo ou nada: confere se ninguém mexeu nos mesmos registros (rev) e grava junto com o histórico
    gravar(ops, hist) {
      return F.runTransaction(db, async t => {
        const refs = ops.map(o => F.doc(db, o.col, o.id));
        const atuais = await Promise.all(refs.map(r => t.get(r)));
        atuais.forEach((s, i) => { if ((s.exists() ? s.data().rev : 0) !== ops[i].rev - 1) throw Object.assign(new Error("conflito"), { code: "conflito" }); });
        const agora = F.serverTimestamp();
        t.set(F.doc(db, "historico", hist.id), { ...hist.doc, quando: agora });
        ops.forEach((o, i) => t.set(refs[i], { d: o.d, ord: o.ord, rev: o.rev, apagado: o.apagado, h: hist.id, por: hist.doc.email, em: agora }));
      });
    },
    ouvirHistorico({ de, ate, limite }, cb, erro) {
      const f = [F.orderBy("quando", "desc"), F.limit(limite)];
      if (de) f.push(F.where("quando", ">=", new Date(de + "T00:00:00")));
      if (ate) f.push(F.where("quando", "<=", new Date(ate + "T23:59:59.999")));
      return F.onSnapshot(F.query(F.collection(db, "historico"), ...f), s => cb(s.docs.map(x => { const d = x.data(); return { id: x.id, ...d, quando: d.quando ? d.quando.toDate() : new Date() }; })), erro);
    }
  };
})();
