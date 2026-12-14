/* financeiro/ponte.js
   Faz o papel de window.claude para o WoodTech Financeiro (financeiro/index-original.html) rodar dentro do CRM
   sem alterar o código da página. Mesmo contrato do adaptador original (Anexo B):
   db.doc(caminho).set/delete/onSnapshot, db.collection(nome).onSnapshot, assets, sample, downloads.

   Modo local (sem banco): documentos no localStorage ('crm-local-fin'), PDFs no IndexedDB.
   Login e papel vêm do CRM: sócio vê tudo; representante só monta propostas (sem custo, imposto e margem).
   Quando houver banco, troque só as funções de "Armazenamento" por chamadas ao Supabase. */
(function () {
  'use strict';

  const CHAVE_FIN = 'crm-local-fin';
  const CHAVE_SESSAO = 'crm-local-sessao';
  const CHAVE_BANCO = 'crm-local-banco';
  const INTERVALO = 4000;
  const COLECOES_DO_REPRESENTANTE = ['propostas', 'clientes']; // só o que ele mesmo criou
  const MAX_PDF = 10 * 1024 * 1024;

  // ---------------------------------------------------------------
  // Login e papel (do CRM)
  // ---------------------------------------------------------------
  function lerJson(chave, padrao) {
    try { return JSON.parse(localStorage.getItem(chave)) ?? padrao; } catch (e) { return padrao; }
  }
  const sessao = lerJson(CHAVE_SESSAO, null);
  if (!sessao || !sessao.user) {
    location.replace('index.html');
    return;
  }
  const uid = sessao.user.id;
  const membro = (lerJson(CHAVE_BANCO, {}).membros || []).find((m) => m.user_id === uid);
  const papel = membro?.papel === 'socio' ? 'socio' : 'representante';
  const ehSocio = papel === 'socio';
  window.WT_PAPEL = papel;

  // ---------------------------------------------------------------
  // Armazenamento dos documentos
  // ---------------------------------------------------------------
  const lerTudo = () => lerJson(CHAVE_FIN, null);
  const gravarTudo = (b) => localStorage.setItem(CHAVE_FIN, JSON.stringify(b));

  // Primeira vez: carrega os dados atuais da empresa (financeiro/dados-iniciais.json, fora do Git)
  // (o CRM pode ter gravado representantes antes: junta, e o que já existe vale mais que a carga inicial)
  const pronto = (async () => {
    if (lerTudo()?.cfg) return;
    let inicial = {};
    try {
      const r = await fetch('financeiro/dados-iniciais.json', { cache: 'no-store' });
      if (r.ok) inicial = await r.json();
    } catch (e) { /* sem carga inicial: começa vazio */ }
    const atual = lerTudo() || {};
    if (atual.cfg) return;
    const junto = { ...inicial };
    for (const [colecao, docs] of Object.entries(atual)) junto[colecao] = { ...(inicial[colecao] || {}), ...docs };
    gravarTudo(junto);
  })();

  const podeVer = (colecao, dados) => {
    if (ehSocio) return true;
    if (colecao === 'cfg') return true; // preços e serviços são necessários para a calculadora
    return COLECOES_DO_REPRESENTANTE.includes(colecao) && dados && dados._autor === uid;
  };
  const podeGravar = (colecao, existente) => {
    if (ehSocio) return true;
    if (!COLECOES_DO_REPRESENTANTE.includes(colecao)) return false;
    return !existente || existente._autor === uid;
  };

  async function ler(caminho) {
    await pronto;
    const [colecao, id] = caminho.split('/');
    const banco = lerTudo() || {};
    const docs = banco[colecao] || {};
    if (id === undefined) {
      return { docs: Object.entries(docs).filter(([, d]) => podeVer(colecao, d)).map(([i, d]) => ({ id: i, data: d })) };
    }
    const d = docs[id];
    return d !== undefined && podeVer(colecao, d) ? { data: d } : null;
  }

  async function gravar(caminho, dados) {
    await pronto;
    const [colecao, id] = caminho.split('/');
    if (!colecao || !id) throw new Error('caminho inválido');
    const banco = lerTudo() || {};
    const docs = (banco[colecao] ||= {});
    const existente = docs[id];
    if (!podeGravar(colecao, existente)) throw Object.assign(new Error('sem permissão'), { code: 'permission-denied' });
    const novo = JSON.parse(JSON.stringify(dados));
    if (COLECOES_DO_REPRESENTANTE.includes(colecao)) novo._autor = existente?._autor || uid; // quem criou continua dono
    docs[id] = novo;
    gravarTudo(banco);
  }

  async function apagar(caminho) {
    await pronto;
    const [colecao, id] = caminho.split('/');
    const banco = lerTudo() || {};
    if (!banco[colecao] || !(id in banco[colecao])) return;
    if (!podeGravar(colecao, banco[colecao][id])) throw Object.assign(new Error('sem permissão'), { code: 'permission-denied' });
    delete banco[colecao][id];
    gravarTudo(banco);
  }

  // ---------------------------------------------------------------
  // PDFs das notas (IndexedDB)
  // ---------------------------------------------------------------
  function abrirArquivos() {
    return new Promise((ok, falha) => {
      const r = indexedDB.open('crm-fin-arquivos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pdf');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => falha(r.error);
    });
  }
  async function arquivo(modo, fn) {
    const banco = await abrirArquivos();
    return new Promise((ok, falha) => {
      const t = banco.transaction('pdf', modo);
      const req = fn(t.objectStore('pdf'));
      t.oncomplete = () => ok(req && req.result);
      t.onerror = () => falha(t.error);
    });
  }
  const assets = {
    upload: async (blob) => {
      if (!ehSocio) throw new Error('sem permissão');
      if (blob.size > MAX_PDF) throw new Error('PDF grande demais');
      const id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, '');
      await arquivo('readwrite', (s) => s.put(new Blob([blob], { type: 'application/pdf' }), id));
      return { id };
    },
    delete: (id) => arquivo('readwrite', (s) => s.delete(String(id))),
  };

  // A página busca o PDF em "/_blob/{id}" (caminho fixo no código): atende daqui
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async function (entrada, opcoes) {
    const url = typeof entrada === 'string' ? entrada : entrada && entrada.url;
    const m = url && /\/_blob\/([A-Za-z0-9_-]+)$/.exec(url);
    if (!m) return fetchOriginal(entrada, opcoes);
    if (!ehSocio) return new Response(null, { status: 403 });
    const blob = await arquivo('readonly', (s) => s.get(m[1])).catch(() => null);
    return blob ? new Response(blob, { status: 200, headers: { 'Content-Type': 'application/pdf' } }) : new Response(null, { status: 404 });
  };

  // ---------------------------------------------------------------
  // window.claude (mesmo formato do adaptador original)
  // ---------------------------------------------------------------
  const ouvintes = new Set();
  async function atualizar(o) {
    try {
      const v = await ler(o.caminho);
      const texto = JSON.stringify(v);
      if (texto === o.ultimo) return;
      o.ultimo = texto;
      o.ok(o.colecao
        ? { docs: ((v && v.docs) || []).map((d) => ({ id: d.id, data: () => d.data })) }
        : { exists: !!v, data: () => v && v.data });
    } catch (e) { if (o.falha) o.falha(e); }
  }
  function ouvir(caminho, colecao, ok, falha) {
    const o = { caminho, colecao, ok, falha, ultimo: undefined };
    ouvintes.add(o);
    atualizar(o);
    return () => ouvintes.delete(o);
  }
  const depois = () => ouvintes.forEach(atualizar);
  setInterval(() => { if (!document.hidden) depois(); }, INTERVALO);
  window.addEventListener('storage', (e) => { if (e.key === CHAVE_FIN) depois(); }); // outra aba mudou

  const db = {
    doc: (caminho) => ({
      set: async (dados) => { await gravar(caminho, dados); depois(); },
      delete: async () => { await apagar(caminho); depois(); },
      onSnapshot: (ok, falha) => ouvir(caminho, false, ok, falha),
    }),
    collection: (nome) => ({ onSnapshot: (ok, falha) => ouvir(nome, true, ok, falha) }),
  };
  // Sem IA no modo local: a página lê a nota por regras e a pessoa confere os campos
  const sample = { json: async () => { throw new Error('sem IA'); } };
  const downloads = {
    save: async ({ filename, data }) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      return { status: 'saved' };
    },
  };
  window.claude = { use: async (nome) => ({ db, sample, assets: ehSocio ? assets : null, downloads }[nome] || null) };

  // ---------------------------------------------------------------
  // Integração visual com o CRM (sem mexer no HTML da página)
  // ---------------------------------------------------------------
  const css = document.createElement('style');
  css.textContent = `
    /* Botão redondo e pequeno de voltar ao CRM: não pode roubar espaço das abas */
    .wt-voltar{display:inline-grid;place-items:center;flex:none;width:36px;height:36px;border-radius:50%;border:1px solid var(--line);
      color:var(--ink);text-decoration:none;font:600 18px/1 Inter,system-ui,sans-serif;background:var(--card)}
    .wt-voltar:hover,.wt-voltar:focus-visible{border-color:var(--acc);color:var(--acc)}
    /* Menu alinhado à direita cortava as primeiras abas quando não cabia: agora rola */
    #nav{justify-content:safe flex-end}
    ${ehSocio ? '' : `
    /* Representante: só a calculadora de propostas, sem custo, imposto e margem */
    #nav button:not([data-tab="propostas"]){display:none!important}
    main > section:not(#propostas){display:none!important}
    #qKpi .kpi:nth-child(even),#qRes > p.mut,label:has(> #q_imp){display:none!important}
    `}`;
  document.head.appendChild(css);

  document.addEventListener('DOMContentLoaded', () => {
    const barra = document.querySelector('header .bar');
    if (barra) {
      const voltar = document.createElement('a');
      voltar.href = 'app.html';
      voltar.className = 'wt-voltar';
      voltar.textContent = "\u2190";
      voltar.title = "Voltar ao CRM";
      voltar.setAttribute("aria-label", "Voltar ao CRM");
      barra.insertBefore(voltar, barra.firstChild);
    }
    if (!ehSocio) {
      const aba = document.querySelector('[data-tab="propostas"]');
      if (aba) aba.click();
      else setTimeout(() => document.querySelector('[data-tab="propostas"]')?.click(), 50);
    }
  });
})();
