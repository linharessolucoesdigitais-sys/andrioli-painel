/* Sistema online: login, dados compartilhados, histórico (auditoria) e usuários.
   Cada carro, lançamento, empréstimo etc. é um documento. Ao salvar, só o que mudou é enviado, numa
   gravação única com a entrada do histórico. Nada é apagado de verdade: o registro fica marcado "apagado". */
const COLECOES = ["carros", "lancamentos", "emprestimos", "recorrentes", "config", "usuarios"];
const Nuvem = (() => {
  let eu = null, dono = false, pronto = false, base = {}, srv = {}, chegou = new Set(), parar = [];
  let fila = Promise.resolve(), pendentes = 0, lote = 0, aberto = null, faltaImportar = false, importando = false;
  const limpo = o => JSON.parse(JSON.stringify(o));
  const canon = o => JSON.stringify(o, (k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);

  /* ---------- dados do programa <-> documentos ---------- */
  function paraDocs(d) {
    const m = {}, lista = (col, a) => (a || []).forEach(x => { m[col + "/" + x.id] = x; });
    lista("carros", d.carros); lista("lancamentos", (d.balanco || {}).lancamentos); lista("emprestimos", d.emprestimos); lista("recorrentes", d.recorrentes);
    m["config/geral"] = { versao: d.versao || 1, marcas: d.marcas || [], caixaInicial: (d.balanco || {}).caixaInicial || {}, acertosLucas: d.acertosLucas || [],
      importados: d.importados || {}, correcoes: d.correcoes || {}, caixaLigado: d.caixaLigado || "", base: d.base || {} };
    m["config/exercicios"] = { anos: d.exercicios || {} };
    Object.entries(d.usuarios || {}).forEach(([e, u]) => { m["usuarios/" + e] = u; });
    return m;
  }
  function paraDados() {
    const vivos = col => Object.entries(base).filter(([k, x]) => k.startsWith(col + "/") && !x.apagado).sort((a, b) => a[1].ord - b[1].ord || (a[0] < b[0] ? -1 : 1));
    const l = col => vivos(col).map(([, x]) => limpo(x.d));
    const g = base["config/geral"] ? limpo(base["config/geral"].d) : {}, ex = base["config/exercicios"] ? limpo(base["config/exercicios"].d) : {};
    return { versao: g.versao || 1, atualizado: new Date().toISOString(), carros: l("carros"), balanco: { caixaInicial: g.caixaInicial || {}, lancamentos: l("lancamentos") },
      emprestimos: l("emprestimos"), recorrentes: l("recorrentes"), marcas: g.marcas && g.marcas.length ? g.marcas : MARCAS_PADRAO.slice(), acertosLucas: g.acertosLucas || [], importados: g.importados || {},
      correcoes: g.correcoes || {}, caixaLigado: g.caixaLigado || hojeISO(), base: g.base || {}, exercicios: ex.anos || {},
      usuarios: Object.fromEntries(vivos("usuarios").map(([k, x]) => [k.slice(9), limpo(x.d)])) };
  }
  function usar(d) {
    dados = d;
    RESULTADO_PLANILHA = (d.base || {}).resultado || {};
    BASE_SOCIOS = (d.base || {}).socios || { ate: "2026-08-31", capital: 0, lucros: 0 };
  }

  /* ---------- texto do histórico ---------- */
  const TIPO = { carros: "Carro", lancamentos: "Livro caixa", emprestimos: "Empréstimo", recorrentes: "Despesa recorrente", config: "Configuração", usuarios: "Usuário" };
  const ROT = { socio: "Sócio", modelo: "Modelo", marca: "Marca", cor: "Cor", ano: "Ano", tipo: "Tipo", placa: "Placa", km: "Km", dataCompra: "Data da compra", custo: "Valor de compra", origem: "Comprado de", dataVenda: "Data da venda",
    venda: "Valor de venda", comissao: "Comissão", comprador: "Vendido para", obs: "Observações", reparos: "Reparo", posVenda: "Pós-venda", pagCompra: "Pagamento da compra", pagVenda: "Pagamento da venda", parceria: "Parceria",
    parceriaPct: "% da parceria", data: "Data", categoria: "Tipo/sócio", descricao: "Descrição", valor: "Valor", credor: "Credor", custos: "Custos", taxa: "Taxa % a.m.", sistema: "Sistema", parcelas: "Parcela", dia: "Dia",
    inicio: "Começa em", fim: "Termina em", pulados: "Meses pulados", vencimento: "Vencimento", pago: "Pago em", recebido: "Recebido em", perda: "Perda em", valorQuitado: "Valor quitado", valorPago: "Valor pago", aLancar: "A lançar",
    marcas: "Marcas", caixaInicial: "Caixa inicial", anos: "Anos encerrados", nome: "Nome", ativo: "Acesso liberado", papel: "Papel", conferir: "Conferir", venc: "Vencimento", amort: "Amortização", juros: "Juros", acertosLucas: "Acertos do Lucas" };
  const OCULTOS = new Set(["id", "semCaixa", "carro", "ref", "emprestimo", "recorrente", "trocaCarroId", "trocaDe", "n", "versao", "importados", "correcoes", "caixaLigado", "base"]);
  const DINHEIRO = new Set(["custo", "venda", "comissao", "valor", "custos", "valorQuitado", "valorPago", "amort", "juros"]);
  const texto = (k, v) => v == null || v === "" ? "" : typeof v === "boolean" ? (v ? "sim" : "não") : DINHEIRO.has(k) && typeof v === "number" ? moeda(v)
    : /^\d{4}-\d\d-\d\d$/.test(v) ? dataBR(v) : Array.isArray(v) ? v.map(x => texto("", x)).join(", ") : typeof v === "object" ? Object.entries(v).map(([a, b]) => `${ROT[a] || a}: ${texto(a, b)}`).join("; ") : String(v);
  const linhaItem = i => Object.entries(i).filter(([k, v]) => !OCULTOS.has(k) && v != null && v !== "").map(([k, v]) => k === "descricao" ? v : `${(ROT[k] || k).toLowerCase()} ${texto(k, v)}`).join(", ");
  function mudancas(a, b) {
    a = a || {}; b = b || {}; const r = [];
    [...new Set([...Object.keys(a), ...Object.keys(b)])].forEach(k => {
      if (OCULTOS.has(k) || canon(a[k]) === canon(b[k])) return;
      const x = a[k], y = b[k], ehLista = l => Array.isArray(l) && l.some(i => i && typeof i === "object");
      if (ehLista(x) || ehLista(y)) {
        const ch = i => i.id || i.n, A = new Map((x || []).map(i => [ch(i), i])), B = new Map((y || []).map(i => [ch(i), i]));
        new Set([...A.keys(), ...B.keys()]).forEach(id => {
          const p = A.get(id), q = B.get(id); if (canon(p) === canon(q)) return;
          r.push({ c: ROT[k] || k, de: p ? linhaItem(p) : "", para: q ? linhaItem(q) : "" });
        });
        return;
      }
      const de = texto(k, x), para = texto(k, y);
      if (de !== para) r.push({ c: ROT[k] || k, de, para });
    });
    return r;
  }
  const nomeDe = (col, id, d) => col === "carros" ? nomeCarro(d) : col === "lancamentos" ? `${TIPO_ROT[d.tipo] || d.tipo}${d.categoria ? " (" + d.categoria + ")" : ""}: ${d.descricao || ""} — ${moeda(d.valor)} em ${dataBR(d.data)}`
    : col === "emprestimos" ? `${d.credor} ${moeda(d.valor)}` : col === "recorrentes" ? `${d.descricao} ${moeda(d.valor)}` : col === "usuarios" ? `${d.nome} <${id}>` : id === "exercicios" ? "Encerramento de ano" : "Dados gerais";

  /* ---------- salvar ---------- */
  function operacoes() {
    const m = paraDocs(limpo(dados)), ops = [];
    let ord = Date.now();
    Object.entries(m).forEach(([ref, d]) => {
      const b = base[ref];
      if (b && !b.apagado && canon(b.d) === canon(d)) return;
      const [col, id] = [ref.slice(0, ref.indexOf("/")), ref.slice(ref.indexOf("/") + 1)];
      ops.push({ ref, col, id, d, antes: b && !b.apagado ? b.d : null, op: b && !b.apagado ? "alterou" : "criou", ord: b ? b.ord : ord++, rev: (b ? b.rev : 0) + 1, apagado: false });
    });
    Object.entries(base).forEach(([ref, b]) => {
      if (b.apagado || m[ref]) return;
      const [col, id] = [ref.slice(0, ref.indexOf("/")), ref.slice(ref.indexOf("/") + 1)];
      ops.push({ ref, col, id, d: b.d, antes: b.d, op: "apagou", ord: b.ord, rev: b.rev + 1, apagado: true });
    });
    return ops;
  }
  const aplicarBase = ops => ops.forEach(o => { base[o.ref] = { d: limpo(o.d), ord: o.ord, rev: o.rev, apagado: o.apagado }; });
  const novoHist = (ops, resumo, auto, semDetalhe) => ({ id: novoId(), doc: { email: eu.email, resumo: ops.length === 1 && ops[0].col !== "carros" && ops[0].col !== "config" && ops[0].col !== "usuarios" ? `${resumo || ""} · ${nomeDe(ops[0].col, ops[0].id, ops[0].d)}` : resumo || "", auto: !!auto, acao: (ops.find(o => o.col === "carros") || ops[0]).op, refs: ops.map(o => o.ref),
    itens: semDetalhe ? [] : ops.map(o => ({ op: o.op, tipo: TIPO[o.col], nome: nomeDe(o.col, o.id, o.d), mud: o.op === "apagou" ? mudancas(o.antes, null) : mudancas(o.antes, o.d) })) } });
  function falhou(e, auto) {
    lote++; base = limpo(srv); usar(paraDados()); render(); estado();
    if (e.code === "permission-denied") alert("O servidor não aceitou esta alteração: seu usuário não tem permissão para ela. Nada foi salvo.");
    else if (auto) return;
    else if (e.code === "conflito") alert("Outra pessoa alterou este mesmo registro enquanto você editava. Sua alteração NÃO foi salva.\n\nOs dados na tela já são os atuais: confira e faça a alteração de novo.");
    else alert("Sem conexão com o servidor: a última alteração NÃO foi salva. Verifique a internet e registre de novo.\n\n(" + (e.message || e) + ")");
  }
  function salvar(motivo, auto) {
    if (!pronto || importando) return;
    const ops = operacoes();
    if (!ops.length) return;
    // a ficha aberta ficou desatualizada: alguém salvou o mesmo registro depois que ela foi aberta
    if (aberto && ops.some(o => o.ref === aberto.ref) && ((base[aberto.ref] || {}).rev || 0) !== aberto.rev) return falhou({ code: "conflito" });
    if (!navigator.onLine) return falhou({ message: "computador sem internet" }, auto);
    const h = novoHist(ops, motivo, auto), meu = lote;
    aplicarBase(ops); if (aberto && base[aberto.ref]) aberto.rev = base[aberto.ref].rev;
    pendentes++; estado();
    fila = fila.then(async () => {
      if (meu !== lote) return;                  // uma gravação anterior falhou: esta partia dela
      await Servidor.gravar(ops, h);
      ops.forEach(o => { if (((srv[o.ref] || {}).rev || 0) < o.rev) srv[o.ref] = { d: limpo(o.d), ord: o.ord, rev: o.rev, apagado: o.apagado }; });
    }).catch(e => falhou(e, auto)).finally(() => { pendentes--; estado(); });
    return fila;
  }
  function estado() {
    const e = $("nvEstado"); if (!e) return;
    e.textContent = pendentes ? "Salvando…" : navigator.onLine ? "Tudo salvo" : "Sem internet";
    e.className = "nv-estado" + (pendentes ? " indo" : navigator.onLine ? "" : " fora");
  }
  window.addEventListener("online", estado); window.addEventListener("offline", estado);
  window.addEventListener("beforeunload", ev => { if (pendentes) ev.preventDefault(); });

  /* ---------- receber ---------- */
  function recebeu(col, mud) {
    let mudou = false;
    mud.forEach(([id, x]) => {
      if (!x) return;
      const ref = col + "/" + id, n = { d: x.d, ord: x.ord, rev: x.rev, apagado: !!x.apagado };
      if (!srv[ref] || srv[ref].rev <= n.rev) srv[ref] = n;
      if (!base[ref] || base[ref].rev < n.rev) { base[ref] = limpo(n); mudou = true; }
    });
    const meu = eu && srv["usuarios/" + eu.email];
    if (meu && (meu.apagado || !meu.d.ativo)) return erroAcesso({ code: "permission-denied" });     // bloqueado durante o uso
    const primeira = !chegou.has(col); chegou.add(col);
    if (importando) return;
    if (!pronto) { if (chegou.size === COLECOES.length) comecar(); return; }
    if (mudou) { usar(paraDados()); render(); }
    else if (primeira) render();
  }
  function comecar() {
    faltaImportar = !base["config/geral"];
    usar(paraDados()); pronto = true;
    $("entrada").hidden = true; document.body.classList.remove("trancado"); estado();
    if (!faltaImportar && gerarRecorrentes()) salvar("Lançamento automático de despesa recorrente", true);
    render();
  }

  /* ---------- entrada ---------- */
  function tela(msg, botao) {
    pronto = false; document.body.classList.add("trancado");
    document.querySelectorAll("dialog[open]").forEach(d => d.close());
    $("entrada").hidden = false; $("enMsg").textContent = msg || ""; $("enEntrar").hidden = botao === "nada" || botao === "sair"; $("enSair").hidden = botao !== "sair";
  }
  function desligar() { parar.forEach(f => f()); parar = []; base = {}; srv = {}; chegou = new Set(); lote++; aberto = null; usar({ versao: 1, carros: [] }); Historico.desligar(); modo = "carros"; $("modos").value = modo; render(); }
  async function usuarioMudou(u) {
    desligar(); eu = u; dono = false;
    if (!u) return tela("");
    tela("Carregando os dados…", "nada");
    try {
      let doc = await Servidor.ler("usuarios", u.email);
      if (!doc) {       // primeiro acesso do administrador: as regras do banco só aceitam isto do e-mail dele
        const d = { nome: u.nome, ativo: true, papel: "dono" };
        const op = { ref: "usuarios/" + u.email, col: "usuarios", id: u.email, d, antes: null, op: "criou", ord: Date.now(), rev: 1, apagado: false };
        await Servidor.gravar([op], novoHist([op], "Administrador cadastrado"));
        doc = { d };
      }
      if (doc.apagado || !doc.d.ativo) throw { code: "permission-denied" };
      eu.nome = doc.d.nome || u.nome; dono = doc.d.papel === "dono";
      $("nvNome").textContent = eu.nome; $("nvNome").title = eu.email; document.body.classList.toggle("dono", dono);
      parar = COLECOES.map(c => Servidor.ouvir(c, m => recebeu(c, m), e => { if (eu) erroAcesso(e); }));
    } catch (e) { erroAcesso(e); }
  }
  function erroAcesso(e) {
    const email = eu ? eu.email : "";
    desligar(); $("vHistorico") && ($("tHist").innerHTML = "");
    tela(e.code === "permission-denied" ? `O e-mail ${email} não tem acesso a este sistema. Peça a liberação ao administrador ou entre com outra conta.` : "Não foi possível carregar os dados: " + (e.message || e.code), "sair");
  }

  /* ---------- cópia e importação ---------- */
  function baixarCopia() {
    const { usuarios, ...d } = dados, a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 1)], { type: "application/json" }));
    a.download = `andrioli-copia-${hojeISO()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importar(arquivo) {
    let d; try { d = JSON.parse(await arquivo.text()); } catch (e) { return alert("Este arquivo não é uma cópia de dados do programa."); }
    if (!d || !Array.isArray(d.carros) || !(d.balanco || {}).lancamentos) return alert("Este arquivo não é uma cópia de dados do programa.");
    if (!(d.base || {}).resultado) return alert("Este arquivo é de uma versão antiga. Abra uma vez o programa do computador (ele atualiza o arquivo sozinho) e escolha o arquivo de novo.");
    if (!confirm(`Enviar para o sistema online ${d.carros.length} carros e ${d.balanco.lancamentos.length} lançamentos (dados de ${new Date(d.atualizado).toLocaleString("pt-BR")})?`)) return;
    usar({ ...d, usuarios: dados.usuarios });
    let ops = operacoes(), i = 0; const cfg = ops.filter(o => o.col === "config"), resto = ops.filter(o => o.col !== "config");
    const lotes = []; for (let k = 0; k < resto.length; k += 150) lotes.push(resto.slice(k, k + 150));
    lotes.push(cfg);                            // por último: é o sinal de que a importação terminou
    pendentes++; estado(); importando = true;
    try {
      for (const l of lotes) { toast(`Enviando… ${Math.round(100 * i++ / lotes.length)}%`); await Servidor.gravar(l, novoHist(l, `Importação dos dados do computador (${i} de ${lotes.length}): ${l.length} registros`, false, true)); aplicarBase(l); }
      faltaImportar = false; usar(paraDados()); toast("Dados enviados");
    } catch (e) { alert("O envio parou no meio: " + (e.message || e) + "\nEscolha o arquivo de novo para continuar de onde parou."); usar(paraDados()); }
    importando = false; pendentes--; estado(); render();
  }

  /* fichas abertas: guarda a versão do registro, para não sobrescrever o que outro sócio salvou */
  const vigiar = (nome, col, dlg) => { const f = window[nome]; window[nome] = function (x, ...r) { aberto = x && x.id ? { ref: `${col}/${x.id}`, rev: (base[`${col}/${x.id}`] || {}).rev || 0 } : null; return f.call(this, x, ...r); }; $(dlg).addEventListener("close", () => { if (!document.querySelector("dialog[open]")) aberto = null; }); };
  return {
    salvar, baixarCopia, importar, usuarioMudou, tela, get dono() { return dono; }, get eu() { return eu; }, get faltaImportar() { return faltaImportar; },
    iniciar() { vigiar("abrirFicha", "carros", "dlgCarro"); vigiar("abrirLanc", "lancamentos", "dlgLanc"); vigiar("abrirEmp", "emprestimos", "dlgEmp"); vigiar("abrirRec", "recorrentes", "dlgRec"); }
  };
})();

/* =================== tela Histórico =================== */
const Historico = (() => {
  let parar = null, lista = [], limite = 100, chave = "";
  const nome = email => ((dados.usuarios || {})[email] || {}).nome || email;
  const ACAO = { criou: ["Registrou", "ok"], alterou: ["Alterou", "warn"], apagou: ["Apagou", "bad"] };
  function desligar() { if (parar) parar(); parar = null; chave = ""; lista = []; }
  function ligar() {
    const f = { de: $("hDe").value, ate: $("hAte").value, limite }, k = JSON.stringify(f);
    if (k === chave && parar) return;
    if (parar) parar(); chave = k;
    parar = Servidor.ouvirHistorico(f, l => { lista = l; if (modo === "historico") desenhar(); }, e => { $("tHist").innerHTML = `<tbody><tr><td class="vazio">Não foi possível ler o histórico (${esc(e.message || e.code)}).</td></tr></tbody>`; });
  }
  const filtrada = () => {
    const q = $("hQuem").value, a = $("hAcao").value, t = $("hTexto").value.trim().toLowerCase();
    return lista.filter(h => (!q || h.email === q) && (!a || h.acao === a || (h.itens || []).some(i => i.op === a)) &&
      (!t || JSON.stringify([h.resumo, h.itens]).toLowerCase().includes(t)));
  };
  const hora = d => d.toLocaleTimeString("pt-BR"), dia = d => d.toLocaleDateString("pt-BR");
  function desenhar() {
    const q = $("hQuem").value, quem = [...new Set([...Object.keys(dados.usuarios || {}), ...lista.map(h => h.email)])];
    $("hQuem").innerHTML = '<option value="">Todas as pessoas</option>' + quem.map(e => `<option value="${esc(e)}">${esc(nome(e))}</option>`).join(""); $("hQuem").value = q;
    const abertos = new Set([...document.querySelectorAll("#tHist details[open]")].map(d => d.dataset.h)), ls = filtrada();
    $("tHist").innerHTML = ls.length ? `<thead><tr><th>Data</th><th>Horário</th><th>Quem</th><th>Ação</th><th>Registro</th></tr></thead><tbody>` + ls.map(h => {
      const [rot, cls] = ACAO[h.acao] || [h.acao, ""];
      return `<tr><td>${dia(h.quando)}</td><td>${hora(h.quando)}</td><td title="${esc(h.email)}">${h.auto ? "Automático" : esc(nome(h.email))}${h.auto ? `<br><small>ao abrir: ${esc(nome(h.email))}</small>` : ""}</td><td><span class="selo ${cls}" style="margin:0">${esc(rot)}</span></td><td class="h-reg">${
        (h.itens || []).length ? `<details data-h="${esc(h.id)}" ${abertos.has(h.id) ? "open" : ""}><summary>${esc(h.resumo || h.itens[0].nome)}</summary>${h.itens.map(i => `<div class="h-item"><b>${(ACAO[i.op] || [i.op])[0]} · ${esc(i.tipo)}:</b> ${esc(i.nome)}${
          i.mud.length ? `<ul>${i.mud.map(m => `<li>${esc(m.c)}: ${m.de ? `<span class="h-de">${esc(m.de)}</span>` : ""}${m.de && m.para ? " → " : ""}${m.para ? `<span class="h-para">${esc(m.para)}</span>` : m.de && i.op === "alterou" ? " (retirado)" : ""}</li>`).join("")}</ul>` : ""}</div>`).join("")}</details>` : esc(h.resumo)}</td></tr>`;
    }).join("") + "</tbody>" : `<tbody><tr><td class="vazio">Nenhum registro${lista.length ? " com este filtro" : ""}.</td></tr></tbody>`;
    $("hMais").hidden = lista.length < limite;
    $("hInfo").textContent = `${ls.length} registro(s)${lista.length >= limite ? " — há mais antigos: use “Carregar mais” ou escolha as datas" : ""}. O horário é o do servidor. O histórico não pode ser alterado nem apagado pelo sistema.`;
  }
  function csv() {
    const l = [["Data", "Horário", "Nome", "E-mail", "Ação", "Tipo", "Registro", "Detalhes"]];
    filtrada().forEach(h => ((h.itens || []).length ? h.itens : [{ op: h.acao, tipo: "", nome: h.resumo, mud: [] }]).forEach(i =>
      l.push([dia(h.quando), hora(h.quando), h.auto ? "Automático" : nome(h.email), h.email, (ACAO[i.op] || [i.op])[0], i.tipo, i.nome, i.mud.map(m => `${m.c}: ${m.de || "—"} → ${m.para || "—"}`).join(" | ")])));
    // célula começando por = + - @ viraria fórmula no Excel
    const t = "\ufeff" + l.map(r => r.map(v => { v = String(v ?? ""); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(";")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "text/csv;charset=utf-8" })); a.download = `Andrioli Veículos - Histórico ${hojeISO()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  ["hDe", "hAte"].forEach(i => $(i).onchange = () => { limite = 100; ligar(); });
  ["hQuem", "hAcao"].forEach(i => $(i).onchange = desenhar); $("hTexto").oninput = desenhar;
  $("hMais").onclick = () => { limite += 200; ligar(); }; $("hCsv").onclick = csv;
  return { desligar, render() { ligar(); desenhar(); } };
})();

/* =================== tela Usuários (só o administrador) =================== */
function renderUsuarios() {
  const u = Object.entries(dados.usuarios || {});
  $("tUsu").innerHTML = `<thead><tr><th>Nome</th><th>E-mail (conta Google)</th><th>Situação</th><th></th></tr></thead><tbody>` + u.map(([e, x]) =>
    `<tr><td>${esc(x.nome)}</td><td>${esc(e)}</td><td><span class="selo ${x.ativo ? "ok" : "bad"}" style="margin:0">${x.papel === "dono" ? "administrador" : x.ativo ? "liberado" : "bloqueado"}</span></td><td>${x.papel === "dono" ? "" : `<button class="btn" data-usu="${esc(e)}">${x.ativo ? "Bloquear acesso" : "Liberar acesso"}</button>`}</td></tr>`).join("") + "</tbody>";
}
$("tUsu").onclick = ev => {
  const e = ev.target.dataset.usu; if (!e) return; const x = dados.usuarios[e];
  if (!confirm(`${x.ativo ? "Bloquear" : "Liberar"} o acesso de ${x.nome} (${e})?`)) return;
  x.ativo = !x.ativo; gravar(`Acesso de ${x.nome} ${x.ativo ? "liberado" : "bloqueado"}`);
};
$("formUsu").onsubmit = ev => {
  ev.preventDefault();
  const nome = $("uNome").value.trim(), email = $("uEmail").value.trim().toLowerCase();
  if (!nome || !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) return alert("Informe o nome e um e-mail válido.");
  if (dados.usuarios[email]) return alert("Este e-mail já está cadastrado.");
  dados.usuarios[email] = { nome, ativo: true, papel: "socio" };
  $("uNome").value = $("uEmail").value = ""; gravar(`Acesso liberado para ${nome}`);
};

/* =================== início =================== */
$("enEntrar").onclick = () => Servidor.entrar().catch(e => { if (!/popup-closed|cancelled-popup/.test(e.code || "")) $("enMsg").textContent = /popup-blocked/.test(e.code) ? "O navegador bloqueou a janela do Google. Permita pop-ups para este site e tente de novo." : "Não foi possível entrar: " + (e.message || e.code); });
$("enSair").onclick = () => Servidor.sair();
$("nvSair").onclick = () => { if (confirm("Sair do sistema neste aparelho?")) Servidor.sair(); };
$("btnCopia").onclick = Nuvem.baixarCopia;
Nuvem.iniciar();
(async () => {
  if (window.top !== window.self) return Nuvem.tela("Abra o sistema direto no endereço dele.", "nada");
  if (!window.FIREBASE_CONFIG && !window.SERVIDOR_TESTE) return Nuvem.tela("O sistema online ainda não foi configurado.", "nada");
  try { await Servidor.iniciar(Nuvem.usuarioMudou); } catch (e) { Nuvem.tela("Sem conexão com o servidor. Verifique a internet e recarregue a página.", "nada"); }
})();
