// Regras do painel de representantes (funções puras, sem tela e sem banco).
// O cadastro é o mesmo da aba Comissões do financeiro: { nome, tel, pct }, id "r" + base36.

const num = (v) => Number(v) || 0;

/** Junta cadastro, login ligado, leads, vendas e comissões de cada representante. */
export function montarPainelRepresentantes({ reps = {}, notas = {}, lancamentos = {}, membros = [], leads = [] }) {
  const comissoes = Object.values(lancamentos).filter((l) => l.cat === 'comissao');
  return Object.entries(reps)
    .map(([id, r]) => {
      const membro = membros.find((m) => m.representante_id === id) ?? null;
      const meusLeads = membro ? leads.filter((l) => l.vendedor_id === membro.user_id) : [];
      const minhas = comissoes.filter((c) => c.rep === id);
      const vendas = minhas.reduce((a, c) => a + num(notas[c.ref]?.valor ?? notas[c.nota]?.valor), 0);
      return {
        id,
        nome: r.nome ?? '',
        tel: r.tel ?? '',
        pct: num(r.pct),
        user_id: membro?.user_id ?? null,
        login: membro ? (membro.email ?? membro.nome) : null,
        leads: meusLeads.length,
        ativos: meusLeads.filter((l) => !['Fechado', 'Perdido'].includes(l.etapa)).length,
        fechados: meusLeads.filter((l) => l.etapa === 'Fechado').length,
        vendas,
        comissao: minhas.reduce((a, c) => a + num(c.valor), 0),
        aPagar: minhas.filter((c) => !c.pago).reduce((a, c) => a + num(c.valor), 0),
        pago: minhas.filter((c) => c.pago).reduce((a, c) => a + num(c.valor), 0),
        temComissao: minhas.length > 0,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Valida o cadastro. Devolve { valido, erros, dados }. */
export function validarRepresentante({ nome, tel, pct }, existentes = {}, idAtual = null) {
  const erros = {};
  const n = String(nome ?? '').trim();
  const p = Number(String(pct ?? '').replace(',', '.'));
  if (!n) erros.nome = 'Informe o nome.';
  else if (Object.entries(existentes).some(([id, r]) => id !== idAtual && String(r.nome).trim().toLowerCase() === n.toLowerCase())) {
    erros.nome = 'Esse representante já está cadastrado.';
  }
  if (String(pct ?? '').trim() === '' || Number.isNaN(p) || p < 0 || p > 100) erros.pct = 'Informe a % de 0 a 100.';
  return {
    valido: !Object.keys(erros).length,
    erros,
    dados: { nome: n, tel: String(tel ?? '').trim(), pct: Number.isNaN(p) ? 0 : Math.min(100, Math.max(0, p)) },
  };
}

/** Mesmo formato de id que o financeiro usa. */
export const novoIdRepresentante = () => `r${Date.now().toString(36)}`;

/** Comissões do representante: soma pago e a receber. */
export function resumoComissoes(lista) {
  const soma = (f) => lista.filter(f).reduce((a, c) => a + num(c.valor), 0);
  return { aReceber: soma((c) => !c.pago), recebido: soma((c) => c.pago), total: soma(() => true) };
}
