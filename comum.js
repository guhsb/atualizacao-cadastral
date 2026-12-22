/* =====================================================================
   Atualização cadastral Freedom — funções comuns
   ---------------------------------------------------------------------
   COMO FUNCIONA
   - A RH cadastra todo mundo com o NOME COMPLETO (rh.html).
   - A pessoa abre cadastro.html, digita o próprio nome completo e
     envia RG, CPF, CNH (opcional) e comprovante de residência, com fotos.
   - A RH confere: "Conferido" ou "Pedir correção" (com o motivo, que a
     pessoa vê quando entra de novo com o nome).
   - A RH vê quem enviou e quem não enviou, e baixa tudo (.zip + planilha).

   Onde grava: config.js preenchido = Supabase (supabase.sql);
   vazio = modo de teste (só neste navegador).
   ===================================================================== */

/* ---------- formatos ---------- */
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function dois(n){ return String(n).padStart(2, "0"); }
function fmtDH(ms){ const d = new Date(ms); return `${dois(d.getDate())}/${dois(d.getMonth()+1)}/${d.getFullYear()} ${dois(d.getHours())}:${dois(d.getMinutes())}`; }
function fmtDataISO(iso){ if (!iso) return ""; const [a, m, d] = iso.split("-"); return `${d}/${m}/${a}`; }
const so = s => String(s || "").replace(/\D/g, "");
const H = 3600e3, D = 24 * H;

/* nomes dos arquivos que a pessoa manda */
const ARQUIVOS = {
  rgFrente:    "RG frente",
  rgVerso:     "RG verso",
  cpf:         "CPF",
  cnh:         "CNH",
  comprovante: "Comprovante de residência",
};

/* situação de cada pessoa */
const SITUACAO = {
  Aguardando: {chip:"neutro",  texto:"Ainda não enviou"},
  Enviado:    {chip:"atencao", texto:"Enviou · conferir"},
  Corrigir:   {chip:"ruim",    texto:"Pediu correção"},
  Conferido:  {chip:"ok",      texto:"✓ Conferido"},
  Inativo:    {chip:"neutro",  texto:"Acesso desativado"},
};

/* nome para comparar: sem acento, minúsculo, espaços simples ("MARIA  Conceição" = "maria conceicao") */
function normNome(n){ return String(n || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim(); }
/* nome bonito para gravar: espaços simples */
function limparNome(n){ return String(n || "").trim().replace(/\s+/g, " "); }

/* ---------- validações ---------- */
function cpfValido(c){
  c = so(c);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  for (let t = 9; t < 11; t++){
    let s = 0;
    for (let i = 0; i < t; i++) s += Number(c[i]) * (t + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[t])) return false;
  }
  return true;
}
/* CNH: 11 números com 2 dígitos verificadores (regra do DENATRAN) */
function cnhValida(c){
  c = so(c);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  let s = 0;
  for (let i = 0; i < 9; i++) s += Number(c[i]) * (9 - i);
  let d1 = s % 11, desc = 0;
  if (d1 >= 10){ d1 = 0; desc = 2; }
  s = 0;
  for (let i = 0; i < 9; i++) s += Number(c[i]) * (1 + i);
  const x = s % 11;
  // existem 2 jeitos de aplicar o desconto no 2º dígito; aceita os dois para não barrar CNH verdadeira
  const d2a = x >= 10 ? 0 : x - desc;
  let d2b = x - desc; if (d2b < 0) d2b += 11; if (d2b >= 10) d2b = 0;
  return d1 === Number(c[9]) && (d2a === Number(c[10]) || d2b === Number(c[10]));
}

/* ---------- janela e aviso rápido ---------- */
function toast(msg){
  document.querySelectorAll(".toast").forEach(x => x.remove());
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2800);
}
/* botoes: [{txt, cls, acao}] — acao devolve false para manter a janela aberta */
function janela({titulo, html, botoes = [], aoAbrir}){
  const f = document.createElement("div");
  f.className = "fundo";
  f.innerHTML = `<div class="janela" role="dialog" aria-modal="true">
      <div class="janela-top"><h3>${esc(titulo)}</h3><button class="qbtn" data-fechar aria-label="Fechar">✕</button></div>
      <div class="janela-corpo">${html}</div>
      ${botoes.length ? `<div class="janela-pe"></div>` : ""}
    </div>`;
  const fechar = () => f.remove();
  f.addEventListener("click", e => { if (e.target === f) fechar(); });
  f.querySelector("[data-fechar]").onclick = fechar;
  const pe = f.querySelector(".janela-pe");
  botoes.forEach(b => {
    const el = document.createElement("button");
    el.className = "botao " + (b.cls || "");
    el.textContent = b.txt;
    el.onclick = async () => { const r = b.acao ? await b.acao(f) : true; if (r !== false) fechar(); };
    pe.appendChild(el);
  });
  document.body.appendChild(f);
  if (aoAbrir) aoAbrir(f);
  return {fechar, el:f};
}

const LOGO = "https://raw.githubusercontent.com/guhsb/APPS-FREEDOM/main/comum/src/main/assets/logo.png";
function topoHTML(titulo, sub){
  return `<header class="topo">
      <img class="logo" src="${LOGO}" alt="Freedom">
      <div class="tt"><h1>${esc(titulo)}</h1><div class="sub">${esc(sub || "")}</div></div>
    </header>`;
}

/* =====================================================================
   DADOS DE TESTE (somem quando ligar no banco)
   Pessoas e envios em localStorage; fotos em IndexedDB (cabem arquivos
   grandes). Abrir as duas telas no MESMO navegador para testar.
   ===================================================================== */
const CHAVE = "atualizacao_cadastral_teste_v2";
function lerTeste(){
  let d = null;
  try { d = JSON.parse(localStorage.getItem(CHAVE)); } catch(e) {}
  if (!d){
    const T = Date.now();
    d = {seq: 10, pessoas: [
      {id:1, nome:"Bruno Lima Santos",  ativo:true, criado: T - 3*D},
      {id:2, nome:"Carla Mendes Rocha", ativo:true, criado: T - 3*D},
    ], envios: []};
    gravarTeste(d);
  }
  return d;
}
function gravarTeste(d){ localStorage.setItem(CHAVE, JSON.stringify(d)); }

function bancoArquivos(){
  return new Promise((ok, erro) => {
    const r = indexedDB.open("atualizacao_cadastral_arquivos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("arq");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}
async function guardarArquivo(chave, file){
  const db = await bancoArquivos();
  return new Promise((ok, erro) => { const t = db.transaction("arq", "readwrite"); t.objectStore("arq").put(file, chave); t.oncomplete = ok; t.onerror = () => erro(t.error); });
}
async function lerArquivo(chave){
  const db = await bancoArquivos();
  return new Promise((ok, erro) => { const r = db.transaction("arq").objectStore("arq").get(chave); r.onsuccess = () => ok(r.result || null); r.onerror = () => erro(r.error); });
}
async function apagarTudoTeste(){
  localStorage.removeItem(CHAVE);
  const db = await bancoArquivos();
  await new Promise(ok => { const t = db.transaction("arq", "readwrite"); t.objectStore("arq").clear(); t.oncomplete = ok; });
}

/* situação da pessoa = situação do último envio */
function situacaoPessoa(p, ultimo){
  if (!p.ativo) return "Inativo";
  return ultimo ? ultimo.status : "Aguardando";
}

/* =====================================================================
   O QUE AS TELAS PEDEM (modo de teste — mesmas regras do supabase.sql)
   ===================================================================== */
/* o que a pessoa vê do último envio: só situação e NOME das fotos (nunca RG/CPF/endereço) */
function ultimoParaPessoa(e){
  if (!e) return null;
  const arquivos = {};
  Object.entries(e.arquivos || {}).forEach(([k, a]) => arquivos[k] = {nome: a.nome, kb: a.kb});
  return {id: e.id, status: e.status, motivo: e.motivo, criado: e.criado, conferido: e.conferido, arquivos};
}

const CAD_TESTE = {
  /* ---------------- tela do funcionário (cadastro.html) ---------------- */

  /* entrar com o nome completo. Devolve {pessoa:{id,nome}, ultimo} ou null. */
  async entrar(nome){
    const d = lerTeste();
    const p = d.pessoas.find(x => normNome(x.nome) === normNome(nome) && x.ativo);
    if (!p) return null;
    const ultimo = d.envios.filter(e => e.pessoa === p.id && e.status !== "Substituído").sort((a, b) => b.criado - a.criado)[0] || null;
    return {pessoa: {id: p.id, nome: p.nome}, ultimo: ultimoParaPessoa(ultimo)};
  },

  /* enviar. acesso = {nome, id}; manter = {deEnvio, chaves}: fotos do envio
     anterior que a pessoa não trocou (só vale se o envio for DA MESMA pessoa).
     Envio novo substitui o anterior que ainda não foi conferido. */
  async enviar(acesso, dados, arquivos, manter = {}){
    const d = lerTeste();
    const p = d.pessoas.find(x => normNome(x.nome) === normNome(acesso.nome) && x.ativo);
    if (!p) throw new Error("Acesso desativado");
    const id = ++d.seq;
    const info = {};
    for (const [k, f] of Object.entries(arquivos)){
      await guardarArquivo(`${id}/${k}`, f);
      info[k] = {nome: f.name, kb: Math.max(1, Math.round(f.size / 1024)), tipo: f.type};
    }
    const anterior = d.envios.find(e => e.id === manter.deEnvio && e.pessoa === p.id);
    for (const k of (anterior ? manter.chaves || [] : [])){
      const blob = await lerArquivo(`${anterior.id}/${k}`);
      if (blob && anterior.arquivos[k]){ await guardarArquivo(`${id}/${k}`, blob); info[k] = anterior.arquivos[k]; }
    }
    d.envios.forEach(e => { if (e.pessoa === p.id && e.status === "Enviado") e.status = "Substituído"; });
    d.envios.push({id, pessoa: p.id, criado: Date.now(), status: "Enviado", motivo: "", conferido: null, ...dados, arquivos: info});
    gravarTeste(d);
  },

  /* ---------------- tela da RH (rh.html) ---------------- */

  /* todas as pessoas com o último envio de cada uma */
  async pessoas(){
    const d = lerTeste();
    return d.pessoas.map(p => {
      const ultimo = d.envios.filter(e => e.pessoa === p.id && e.status !== "Substituído").sort((a, b) => b.criado - a.criado)[0] || null;
      return {...p, ultimo, situacao: situacaoPessoa(p, ultimo)};
    }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },

  /* nova pessoa. Nome repetido não pode (é ele que a pessoa digita para entrar). */
  async novaPessoa(nome){
    const d = lerTeste();
    nome = limparNome(nome);
    if (d.pessoas.some(p => normNome(p.nome) === normNome(nome))) throw new Error("Nome repetido");
    const p = {id: ++d.seq, nome, ativo: true, criado: Date.now()};
    d.pessoas.push(p); gravarTeste(d);
    return p;
  },

  /* corrigir o nome (tem que ficar igual ao documento) */
  async renomear(id, nome){
    const d = lerTeste();
    nome = limparNome(nome);
    if (d.pessoas.some(p => p.id !== id && normNome(p.nome) === normNome(nome))) throw new Error("Nome repetido");
    d.pessoas.find(x => x.id === id).nome = nome; gravarTeste(d);
  },

  /* desativar / reativar o acesso */
  async ativar(id, ativo){
    const d = lerTeste();
    d.pessoas.find(x => x.id === id).ativo = ativo; gravarTeste(d);
  },

  /* gravação E — conferir: "Conferido" ou "Corrigir" (motivo obrigatório) */
  async conferir(envioId, status, motivo){
    const d = lerTeste();
    const e = d.envios.find(x => x.id === envioId);
    if (!e || e.status !== "Enviado") return;
    e.status = status; e.motivo = motivo || ""; e.conferido = Date.now(); gravarTeste(d);
  },

  /* baixar 1 arquivo (Blob) */
  async arquivo(envioId, chave){ return lerArquivo(`${envioId}/${chave}`); },
};

/* =====================================================================
   MODO NUVEM (Supabase) — usado quando config.js tem url e chave.
   Regras de segurança ficam no banco (supabase.sql).
   ===================================================================== */
const NUVEM = typeof CONFIG !== "undefined" && CONFIG.url && CONFIG.chave && window.supabase;
const sb = NUVEM ? window.supabase.createClient(CONFIG.url, CONFIG.chave) : null;

const ms = t => t ? new Date(t).getTime() : null;
const pessoaDoBanco = r => ({id: r.id, nome: r.nome, ativo: r.ativo, criado: ms(r.criado_em)});
const envioDoBanco = r => ({...r.dados, id: r.id, pessoa: r.pessoa_id, criado: ms(r.criado_em), status: r.status, motivo: r.motivo || "",
                            conferido: ms(r.conferido_em), arquivos: r.arquivos || {}});
function erroNuvem(error){ if (error) throw new Error(error.message || "Erro no banco"); }
const _envios = {}; // id -> envio (para achar o caminho das fotos)

const CAD_NUVEM = {
  async entrar(nome){
    const {data, error} = await sb.rpc("cad_entrar", {p_nome: normNome(nome)});
    erroNuvem(error);
    return data || null;
  },

  async enviar(acesso, dados, arquivos, manter = {}){
    const info = {};
    for (const [k, f] of Object.entries(arquivos)){
      const ext = ((f.name.match(/\.[a-z0-9]{2,5}$/i) || [""])[0] || (f.type === "application/pdf" ? ".pdf" : ".jpg")).toLowerCase();
      const caminho = `${acesso.id}/${crypto.randomUUID()}-${k}${ext}`; // pasta = id da pessoa
      const {error} = await sb.storage.from("cadastro").upload(caminho, f, {contentType: f.type, upsert: false});
      erroNuvem(error);
      info[k] = {nome: f.name, kb: Math.max(1, Math.round(f.size / 1024)), tipo: f.type, caminho};
    }
    const {error} = await sb.rpc("cad_enviar", {p_nome: normNome(acesso.nome), p_dados: dados, p_arquivos: info,
      p_manter: manter.deEnvio ? {deEnvio: manter.deEnvio, chaves: manter.chaves || []} : {}});
    erroNuvem(error);
  },

  /* ---------- RH (precisa estar logada) ---------- */
  async sessao(){ const {data} = await sb.auth.getSession(); return data.session; },
  async login(email, senha){ const {error} = await sb.auth.signInWithPassword({email, password: senha}); erroNuvem(error); },
  async sair(){ await sb.auth.signOut(); },

  async pessoas(){
    const [ps, es] = await Promise.all([
      sb.from("cad_pessoa").select("*"),
      sb.from("cad_envio").select("*").neq("status", "Substituído").order("criado_em", {ascending: false}),
    ]);
    erroNuvem(ps.error); erroNuvem(es.error);
    const ultimo = {};
    es.data.forEach(r => { const e = envioDoBanco(r); _envios[e.id] = e; if (!ultimo[e.pessoa]) ultimo[e.pessoa] = e; });
    return ps.data.map(pessoaDoBanco).map(p => ({...p, ultimo: ultimo[p.id] || null, situacao: situacaoPessoa(p, ultimo[p.id])}))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },

  async novaPessoa(nome){
    nome = limparNome(nome);
    const {data, error} = await sb.from("cad_pessoa").insert({nome, nome_busca: normNome(nome)}).select().single();
    if (error && error.code === "23505") throw new Error("Nome repetido");
    erroNuvem(error);
    return pessoaDoBanco(data);
  },

  async renomear(id, nome){
    nome = limparNome(nome);
    const {error} = await sb.from("cad_pessoa").update({nome, nome_busca: normNome(nome)}).eq("id", id);
    if (error && error.code === "23505") throw new Error("Nome repetido");
    erroNuvem(error);
  },

  async ativar(id, ativo){ const {error} = await sb.from("cad_pessoa").update({ativo}).eq("id", id); erroNuvem(error); },

  async conferir(envioId, status, motivo){
    const {error} = await sb.from("cad_envio").update({status, motivo: motivo || null, conferido_em: new Date().toISOString()})
      .eq("id", envioId).eq("status", "Enviado");
    erroNuvem(error);
  },

  async arquivo(envioId, chave){
    const a = (_envios[envioId] && _envios[envioId].arquivos[chave]) || null;
    if (!a || !a.caminho) return null;
    const {data, error} = await sb.storage.from("cadastro").download(a.caminho);
    erroNuvem(error);
    return data;
  },
};

const CAD = NUVEM ? CAD_NUVEM : CAD_TESTE;

