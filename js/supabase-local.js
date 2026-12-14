// Modo local: imita a parte do Supabase que o CRM usa, guardando tudo no localStorage do navegador.
// Serve para desenvolver e testar sem banco. Liga com `export const MODO_LOCAL = true;` no js/config.js.
// As regras do schema.sql que o front depende (duplicados, cadência, mover_lead, registrar_envio...)
// são reproduzidas aqui para o comportamento ser o mesmo do banco de verdade.
import { ETAPAS } from './constants.js';
import { montarPainelRepresentantes, validarRepresentante, novoIdRepresentante } from './representantes-regras.js';

const CHAVE_BANCO = 'crm-local-banco';
const CHAVE_SESSAO = 'crm-local-sessao';

const CADENCIA_PADRAO = [
  { etapa: 'Novo', dias: null },
  { etapa: 'Mensagem enviada', dias: 2 },
  { etapa: 'Respondeu', dias: 1 },
  { etapa: 'Reunião marcada', dias: null },
  { etapa: 'Proposta enviada', dias: 3 },
  { etapa: 'Fechado', dias: null },
  { etapa: 'Perdido', dias: null },
];

const CHAVE_PRIMARIA = { membros: 'user_id', cadencia: 'etapa', configuracoes_equipe: 'chave' };

// Índices únicos de leads (mesmos nomes do schema.sql: o front lê o nome no erro 23505)
const UNICOS = { leads: [['telefone', 'leads_user_telefone_uniq'], ['cnpj', 'leads_user_cnpj_uniq']] };

// ---------------------------------------------------------------------
// Armazenamento
// ---------------------------------------------------------------------
function bancoVazio() {
  return { leads: [], membros: [], mensagens_padrao: [], historico_contatos: [], cadencia: CADENCIA_PADRAO.map((c) => ({ ...c })), configuracoes_equipe: [] };
}

function lerBanco() {
  try {
    return migrar({ ...bancoVazio(), ...JSON.parse(localStorage.getItem(CHAVE_BANCO) ?? '{}') });
  } catch {
    return bancoVazio();
  }
}

/** Dados gravados antes dos papéis: o primeiro membro vira sócio. */
function migrar(banco) {
  if (banco.membros.length && !banco.membros.some((m) => m.papel === 'socio')) {
    banco.membros.forEach((m, i) => { m.papel ??= i === 0 ? 'socio' : 'representante'; m.representante_id ??= null; });
    if (!banco.membros.some((m) => m.papel === 'socio')) banco.membros[0].papel = 'socio';
  }
  return banco;
}

function salvarBanco(banco) {
  localStorage.setItem(CHAVE_BANCO, JSON.stringify(banco));
}

const agoraIso = () => new Date().toISOString();
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

function hojeLocal(somarDias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + somarDias);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function followUpDaEtapa(banco, etapa) {
  if (etapa === 'Fechado' || etapa === 'Perdido') return null;
  const dias = banco.cadencia.find((c) => c.etapa === etapa)?.dias;
  return dias === null || dias === undefined ? null : hojeLocal(dias);
}

const erro = (code, message) => ({ code, message, details: null, hint: null });
const semPermissao = () => erro('42501', 'new row violates row-level security policy');

// ---------------------------------------------------------------------
// Papéis: sócio vê e faz tudo; representante só os leads dele (mesma regra que o RLS terá no banco)
// ---------------------------------------------------------------------
const ehSocio = (banco, uid) => banco.membros.some((m) => m.user_id === uid && m.papel === 'socio');

/** O que o representante enxerga de cada tabela. */
function visivelAoRepresentante(tabela, linha, banco, uid) {
  if (tabela === 'leads') return linha.vendedor_id === uid;
  if (tabela === 'historico_contatos') {
    return banco.leads.some((l) => l.id === linha.lead_id && l.vendedor_id === uid);
  }
  if (tabela === 'configuracoes_equipe') return false; // chave do Google e afins
  return true; // membros, mensagens_padrao, cadencia
}

/** O que o representante pode gravar. Devolve o erro, ou null se pode. */
function negarAoRepresentante(consulta, uid) {
  const { tabela, op } = consulta;
  if (op === 'select') return null;
  if (tabela === 'leads' || tabela === 'historico_contatos') return null; // limitado aos leads dele pela visibilidade
  if (tabela === 'membros' && op === 'update') return null; // só a própria linha (filtrado abaixo)
  return semPermissao();
}

/** Dados de membro que só o sócio pode mudar. */
const CAMPOS_DO_SOCIO = ['papel', 'representante_id'];

// ---------------------------------------------------------------------
// Sessão (qualquer e-mail e senha entram)
// ---------------------------------------------------------------------
function lerSessao() {
  try { return JSON.parse(localStorage.getItem(CHAVE_SESSAO) ?? 'null'); } catch { return null; }
}

function usuarioAtual() {
  return lerSessao()?.user ?? null;
}

function idDoEmail(email) {
  let h = 0;
  for (const c of email) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `00000000-0000-4000-8000-${h.toString(16).padStart(12, '0').slice(-12)}`;
}

// ---------------------------------------------------------------------
// Regras de gravação (o que os defaults, triggers e constraints fazem no banco)
// ---------------------------------------------------------------------
function completarInsercao(banco, tabela, linha, uid) {
  const l = { ...linha };
  const agora = agoraIso();
  if (tabela === 'leads') {
    l.id ??= uuid();
    l.user_id ??= uid;
    if (!('vendedor_id' in l) || l.vendedor_id === undefined) l.vendedor_id = uid;
    l.etapa ??= 'Novo';
    l.tentativas ??= 0;
    l.criado_em ??= agora;
    l.movido_em ??= agora;
    l.atualizado_em = agora;
    l.follow_up_em ??= followUpDaEtapa(banco, l.etapa);
    for (const c of ['cnpj', 'servico', 'responsavel', 'origem', 'observacoes', 'ultimo_contato_em', 'email', 'cidade', 'uf']) l[c] ??= null;
  } else if (tabela === 'mensagens_padrao') {
    l.id ??= uuid();
    l.user_id ??= uid;
    l.padrao ??= false;
    l.criado_em ??= agora;
    for (const c of ['etapa_gatilho', 'segmento_gatilho', 'servico_gatilho']) l[c] ??= null;
  } else if (tabela === 'historico_contatos') {
    l.id ??= uuid();
    l.user_id ??= uid;
    l.data ??= agora;
    l.tipo ??= 'etapa';
    for (const c of ['mensagem_enviada', 'etapa_anterior', 'etapa_nova', 'nota']) l[c] ??= null;
  } else if (tabela === 'configuracoes_equipe') {
    l.atualizado_em ??= agora;
  }
  return l;
}

function validar(banco, tabela, linha, ignorarId = null) {
  if (tabela === 'leads') {
    if (!String(linha.nome ?? '').trim()) return erro('23502', 'nome é obrigatório');
    if (!/^55[1-9][1-9][0-9]{8,9}$/.test(linha.telefone ?? '')) return erro('23514', 'violates check constraint "leads_telefone_formato"');
    if (linha.etapa && !ETAPAS.includes(linha.etapa)) return erro('23514', 'violates check constraint "leads_etapa_valida"');
  }
  for (const [campo, indice] of UNICOS[tabela] ?? []) {
    if (linha[campo] === null || linha[campo] === undefined) continue;
    if (banco[tabela].some((x) => x.id !== ignorarId && x[campo] === linha[campo])) {
      return erro('23505', `duplicate key value violates unique constraint "${indice}"`);
    }
  }
  return null;
}

// ---------------------------------------------------------------------
// Consulta encadeável: supabase.from('x').select().eq(...).order(...) etc.
// ---------------------------------------------------------------------
class Consulta {
  constructor(tabela) {
    this.tabela = tabela;
    this.op = 'select';
    this.dados = null;
    this.filtros = [];
    this.ordens = [];
    this.inicio = null;
    this.fim = null;
    this.max = null;
    this.modo = 'lista'; // 'lista' | 'single' | 'maybeSingle'
    this.retornar = false;
  }

  select() { if (this.op !== 'select') this.retornar = true; return this; }
  insert(dados) { this.op = 'insert'; this.dados = dados; return this; }
  upsert(dados) { this.op = 'upsert'; this.dados = dados; return this; }
  update(dados) { this.op = 'update'; this.dados = dados; return this; }
  delete() { this.op = 'delete'; return this; }

  eq(col, v) { this.filtros.push((l) => l[col] === v); return this; }
  neq(col, v) { this.filtros.push((l) => l[col] !== v); return this; }
  gte(col, v) { this.filtros.push((l) => String(l[col] ?? '') >= String(v)); return this; }
  or(expr) {
    // Só o formato usado pelo CRM: "campo.eq.valor,campo.eq.valor"
    const partes = expr.split(',').map((p) => p.split('.')).map(([col, , ...v]) => [col, v.join('.')]);
    this.filtros.push((l) => partes.some(([col, v]) => String(l[col] ?? '') === v));
    return this;
  }
  order(col, { ascending = true } = {}) { this.ordens.push([col, ascending]); return this; }
  range(a, b) { this.inicio = a; this.fim = b; return this; }
  limit(n) { this.max = n; return this; }
  single() { this.modo = 'single'; return this; }
  maybeSingle() { this.modo = 'maybeSingle'; return this; }

  then(ok, falha) {
    return Promise.resolve().then(() => this.executar()).then(ok, falha);
  }

  executar() {
    const uid = usuarioAtual()?.id;
    if (!uid) return { data: null, error: erro('PGRST301', 'JWT expired') };
    const banco = lerBanco();
    if (!banco[this.tabela]) return { data: null, error: erro('42P01', `relation "${this.tabela}" does not exist`) };
    const socio = ehSocio(banco, uid);
    if (!socio) {
      const negado = negarAoRepresentante(this, uid);
      if (negado) return { data: null, error: negado };
      this.filtros.push((l) => visivelAoRepresentante(this.tabela, l, banco, uid));
      if (this.tabela === 'membros') this.filtros.push((l) => this.op === 'select' || l.user_id === uid);
      if (this.dados && this.tabela === 'membros') {
        this.dados = { ...this.dados };
        CAMPOS_DO_SOCIO.forEach((c) => delete this.dados[c]);
      }
      if (this.dados && this.tabela === 'leads' && this.op !== 'update') {
        const forcar = (d) => ({ ...d, vendedor_id: uid });
        this.dados = Array.isArray(this.dados) ? this.dados.map(forcar) : forcar(this.dados);
      }
      if (this.dados && this.tabela === 'leads' && this.op === 'update' && 'vendedor_id' in this.dados) {
        this.dados = { ...this.dados, vendedor_id: uid }; // não passa o lead para outra pessoa
      }
      if (this.dados && this.tabela === 'historico_contatos' && this.op !== 'update') {
        const lista = Array.isArray(this.dados) ? this.dados : [this.dados];
        if (!lista.every((h) => visivelAoRepresentante('historico_contatos', h, banco, uid))) {
          return { data: null, error: semPermissao() };
        }
      }
    }
    let linhas;

    if (this.op === 'insert' || this.op === 'upsert') {
      const lista = Array.isArray(this.dados) ? this.dados : [this.dados];
      const pk = CHAVE_PRIMARIA[this.tabela] ?? 'id';
      const novas = [];
      for (const bruto of lista) {
        const existente = this.op === 'upsert' && banco[this.tabela].find((x) => x[pk] === bruto[pk]);
        if (existente) {
          Object.assign(existente, bruto);
          novas.push(existente);
          continue;
        }
        const linha = completarInsercao(banco, this.tabela, bruto, uid);
        const e = validar({ ...banco, [this.tabela]: [...banco[this.tabela], ...novas] }, this.tabela, linha);
        if (e) return { data: null, error: e }; // como no banco: o lote inteiro falha
        novas.push(linha);
      }
      banco[this.tabela].push(...novas.filter((n) => !banco[this.tabela].includes(n)));
      salvarBanco(banco);
      linhas = novas;
    } else if (this.op === 'update') {
      const alvo = banco[this.tabela].filter((l) => this.filtros.every((f) => f(l)));
      for (const l of alvo) {
        const novo = { ...l, ...this.dados };
        if (this.tabela === 'leads') {
          novo.atualizado_em = agoraIso();
          if (novo.etapa !== l.etapa) novo.movido_em = agoraIso();
        }
        const e = validar(banco, this.tabela, novo, l.id);
        if (e) return { data: null, error: e };
        Object.assign(l, novo);
      }
      salvarBanco(banco);
      linhas = alvo;
    } else if (this.op === 'delete') {
      const fica = banco[this.tabela].filter((l) => !this.filtros.every((f) => f(l)));
      const removidos = banco[this.tabela].filter((l) => !fica.includes(l));
      banco[this.tabela] = fica;
      if (this.tabela === 'leads') {
        const ids = new Set(removidos.map((l) => l.id));
        banco.historico_contatos = banco.historico_contatos.filter((h) => !ids.has(h.lead_id)); // on delete cascade
      }
      salvarBanco(banco);
      linhas = removidos;
    } else {
      linhas = banco[this.tabela].filter((l) => this.filtros.every((f) => f(l)));
      for (const [col, asc] of [...this.ordens].reverse()) {
        linhas.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? ''), 'pt-BR') * (asc ? 1 : -1));
      }
      if (this.inicio !== null) linhas = linhas.slice(this.inicio, this.fim + 1);
      if (this.max !== null) linhas = linhas.slice(0, this.max);
    }

    const copia = (linhas ?? []).map((l) => ({ ...l }));
    const devolve = this.op === 'select' || this.retornar;
    if (this.modo === 'single') {
      if (copia.length !== 1) return { data: null, error: erro('PGRST116', 'JSON object requested, multiple (or no) rows returned') };
      return { data: copia[0], error: null };
    }
    if (this.modo === 'maybeSingle') return { data: copia[0] ?? null, error: null };
    return { data: devolve ? copia : null, error: null };
  }
}

// ---------------------------------------------------------------------
// RPCs (mesma lógica das funções do schema.sql)
// ---------------------------------------------------------------------
const RPCS = {
  mover_lead(banco, uid, { p_lead_id, p_etapa, p_manter_follow_up = false }) {
    const lead = banco.leads.find((l) => l.id === p_lead_id);
    if (!lead) return { error: erro('P0002', 'Lead não encontrado') };
    if (lead.etapa === p_etapa) return { data: { ...lead } };
    const anterior = lead.etapa;
    let follow = lead.follow_up_em;
    if (p_etapa === 'Fechado' || p_etapa === 'Perdido') follow = null;
    else if (!p_manter_follow_up) follow = followUpDaEtapa(banco, p_etapa) ?? follow;
    Object.assign(lead, {
      etapa: p_etapa,
      follow_up_em: follow,
      tentativas: ['Novo', 'Mensagem enviada'].includes(p_etapa) ? lead.tentativas : 0,
      movido_em: agoraIso(),
      atualizado_em: agoraIso(),
    });
    banco.historico_contatos.push(completarInsercao(banco, 'historico_contatos',
      { lead_id: p_lead_id, tipo: 'etapa', etapa_anterior: anterior, etapa_nova: p_etapa }, uid));
    return { data: { ...lead } };
  },

  registrar_envio(banco, uid, { p_lead_id, p_mensagem }) {
    const lead = banco.leads.find((l) => l.id === p_lead_id);
    if (!lead) return { error: erro('P0002', 'Lead não encontrado') };
    const anterior = lead.etapa;
    const nova = anterior === 'Novo' ? 'Mensagem enviada' : anterior;
    Object.assign(lead, {
      ultimo_contato_em: agoraIso(),
      etapa: nova,
      tentativas: ['Novo', 'Mensagem enviada'].includes(nova) ? lead.tentativas + 1 : lead.tentativas,
      follow_up_em: followUpDaEtapa(banco, nova) ?? lead.follow_up_em,
      movido_em: nova !== anterior ? agoraIso() : lead.movido_em,
      atualizado_em: agoraIso(),
    });
    banco.historico_contatos.push(completarInsercao(banco, 'historico_contatos',
      { lead_id: p_lead_id, tipo: 'envio', mensagem_enviada: p_mensagem, etapa_anterior: anterior, etapa_nova: nova }, uid));
    return { data: { ...lead } };
  },

  definir_mensagem_padrao(banco, uid, { p_id }) {
    const alvo = banco.mensagens_padrao.find((m) => m.id === p_id);
    if (!alvo) return { error: erro('P0002', 'Mensagem não encontrada') };
    banco.mensagens_padrao.forEach((m) => { m.padrao = m.id === p_id; });
    return { data: null };
  },

  /** Representantes cadastrados no financeiro (para o sócio ligar cada um a um usuário do CRM). */
  representantes_financeiro() {
    const reps = lerFinanceiro().representantes ?? {};
    return { data: Object.entries(reps).map(([id, r]) => ({ id, nome: r.nome, pct: r.pct })) };
  },

  /** Comissões do representante ligado a quem pediu (o sócio pode pedir as de qualquer um). */
  minhas_comissoes(banco, uid, { p_representante_id = null } = {}) {
    const eu = banco.membros.find((m) => m.user_id === uid);
    const repId = eu?.papel === 'socio' && p_representante_id ? p_representante_id : eu?.representante_id;
    if (!repId) return { data: [] };
    const fin = lerFinanceiro();
    const notas = fin.notas ?? {};
    const lista = Object.entries(fin.lancamentos ?? {})
      .filter(([, l]) => l.cat === 'comissao' && l.rep === repId)
      .map(([id, l]) => {
        const nota = notas[l.nota] ?? notas[l.ref] ?? null;
        return {
          id, data: l.data, valor: Number(l.valor) || 0, pct: l.pct ?? null, pago: !!l.pago, descricao: l.desc ?? '',
          cliente: nota?.cliente ?? null, nota_numero: nota?.numero ?? null, nota_valor: nota ? Number(nota.valor) || 0 : null,
        };
      })
      .sort((a, b) => String(b.data).localeCompare(String(a.data)));
    return { data: lista };
  },

  /** Painel de representantes: cadastro do financeiro + login ligado + leads + comissões. */
  representantes_painel(banco) {
    const fin = lerFinanceiro();
    return {
      data: montarPainelRepresentantes({
        reps: fin.representantes, notas: fin.notas, lancamentos: fin.lancamentos, membros: banco.membros, leads: banco.leads,
      }),
    };
  },

  /** Cria ou edita o representante (no cadastro do financeiro) e liga ao login do CRM. */
  salvar_representante(banco, uid, { p_id = null, p_nome, p_tel, p_pct, p_user_id = null }) {
    const fin = lerFinanceiro();
    fin.representantes = fin.representantes ?? {};
    const reps = fin.representantes;
    if (p_id && !reps[p_id]) return { error: erro('P0002', 'Representante não encontrado') };
    const v = validarRepresentante({ nome: p_nome, tel: p_tel, pct: p_pct }, reps, p_id);
    if (!v.valido) return { error: erro('P0001', Object.values(v.erros)[0]) };
    const login = p_user_id ? banco.membros.find((x) => x.user_id === p_user_id) : null;
    if (p_user_id && !login) return { error: erro('P0002', 'Login não encontrado') };
    if (login?.papel === 'socio') return { error: erro('P0001', 'Esse login é de um sócio.') };

    const id = p_id ?? novoIdRepresentante();
    reps[id] = { ...(reps[id] ?? {}), ...v.dados };
    // O financeiro guarda o nome do representante em cada comissão ("quem"): mantém igual
    Object.values(fin.lancamentos ?? {}).forEach((l) => { if (l.cat === 'comissao' && l.rep === id) l.quem = v.dados.nome; });
    gravarFinanceiro(fin);

    // Um login por representante, e um representante por login
    banco.membros.forEach((m) => { if (m.representante_id === id && m.user_id !== p_user_id) m.representante_id = null; });
    if (login) login.representante_id = id;
    return { data: { id } };
  },

  /** Igual ao financeiro: quem já tem comissão lançada não pode ser apagado. */
  excluir_representante(banco, uid, { p_id }) {
    const fin = lerFinanceiro();
    if (!fin.representantes?.[p_id]) return { data: null };
    if (Object.values(fin.lancamentos ?? {}).some((l) => l.cat === 'comissao' && l.rep === p_id)) {
      return { error: erro('P0001', 'Esse representante tem comissão lançada e não pode ser apagado.') };
    }
    delete fin.representantes[p_id];
    gravarFinanceiro(fin);
    banco.membros.forEach((m) => { if (m.representante_id === p_id) m.representante_id = null; });
    return { data: null };
  },
};

// Só para o sócio (e para as comissões do próprio representante)
const RPCS_DO_SOCIO = [
  'definir_mensagem_padrao', 'representantes_financeiro', 'representantes_painel', 'salvar_representante', 'excluir_representante',
];
const RPCS_DO_LEAD = ['mover_lead', 'registrar_envio'];

/** Dados do módulo financeiro (gravados pela financeiro/ponte.js no mesmo navegador). */
function lerFinanceiro() {
  try { return JSON.parse(localStorage.getItem('crm-local-fin') ?? '{}') ?? {}; } catch { return {}; }
}

function gravarFinanceiro(fin) {
  localStorage.setItem('crm-local-fin', JSON.stringify(fin));
}

// ---------------------------------------------------------------------
// Cliente
// ---------------------------------------------------------------------
export function criarClienteLocal() {
  const ouvintes = new Set();
  const avisar = (evento, sessao) => ouvintes.forEach((fn) => fn(evento, sessao));

  return {
    from: (tabela) => new Consulta(tabela),

    async rpc(nome, args) {
      const uid = usuarioAtual()?.id;
      if (!uid) return { data: null, error: erro('PGRST301', 'JWT expired') };
      const banco = lerBanco();
      if (!ehSocio(banco, uid)) {
        const leadAlheio = RPCS_DO_LEAD.includes(nome)
          && !banco.leads.some((l) => l.id === args?.p_lead_id && l.vendedor_id === uid);
        if (RPCS_DO_SOCIO.includes(nome) || leadAlheio) return { data: null, error: semPermissao() };
      }
      const r = RPCS[nome]?.(banco, uid, args ?? {}) ?? { error: erro('PGRST202', `Função ${nome} não existe`) };
      if (!r.error) salvarBanco(banco);
      return { data: r.data ?? null, error: r.error ?? null };
    },

    auth: {
      async getSession() {
        return { data: { session: lerSessao() }, error: null };
      },
      async signInWithPassword({ email }) {
        const e = String(email ?? '').trim().toLowerCase();
        if (!e) return { data: null, error: erro('400', 'Invalid login credentials') };
        const user = { id: idDoEmail(e), email: e };
        const sessao = { user, access_token: 'local' };
        localStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao));
        const banco = lerBanco();
        if (!banco.membros.some((m) => m.user_id === user.id)) {
          // O primeiro a entrar é sócio; os demais entram como representante (o sócio muda em Configurações → Equipe)
          const papel = banco.membros.some((m) => m.papel === 'socio') ? 'representante' : 'socio';
          banco.membros.push({ user_id: user.id, nome: e.split('@')[0], email: e, papel, representante_id: null, criado_em: agoraIso() });
          salvarBanco(banco);
        }
        avisar('SIGNED_IN', sessao);
        return { data: { session: sessao, user }, error: null };
      },
      async signOut() {
        localStorage.removeItem(CHAVE_SESSAO);
        avisar('SIGNED_OUT', null);
        return { error: null };
      },
      onAuthStateChange(fn) {
        ouvintes.add(fn);
        return { data: { subscription: { unsubscribe: () => ouvintes.delete(fn) } } };
      },
    },

    // Tempo real não existe no modo local (só há um navegador)
    channel() {
      const canal = { on: () => canal, subscribe: () => canal, unsubscribe: () => {} };
      return canal;
    },
  };
}

/** Exporta todos os dados locais (para levar ao banco de verdade depois). */
export function exportarBancoLocal() {
  return lerBanco();
}

/**
 * Primeira vez sem o financeiro aberto: carrega os dados atuais da empresa (financeiro/dados-iniciais.json),
 * juntando com o que já existe. Mesma regra da financeiro/ponte.js.
 */
export async function garantirFinanceiro() {
  if (lerFinanceiro().cfg) return;
  let inicial = {};
  try {
    const r = await fetch('financeiro/dados-iniciais.json', { cache: 'no-store' });
    if (r.ok) inicial = await r.json();
  } catch { /* sem carga inicial */ }
  const atual = lerFinanceiro();
  if (atual.cfg || !Object.keys(inicial).length) return;
  const junto = { ...inicial };
  for (const [colecao, docs] of Object.entries(atual)) junto[colecao] = { ...(inicial[colecao] ?? {}), ...docs };
  gravarFinanceiro(junto);
}
