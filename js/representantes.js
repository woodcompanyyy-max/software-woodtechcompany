// Aba "Representantes" (só sócio): cadastro, login ligado, leads, vendas e comissões de cada um.
// Grava no mesmo cadastro da aba Comissões do financeiro, então as duas telas mostram sempre o mesmo.
import * as dados from './dados.js';
import { mensagemDeErro, MODO_LOCAL } from './supabase.js';
import { garantirFinanceiro } from './supabase-local.js';
import { escapeHtml, formatarMoeda, toast, carregando, confirmar } from './ui.js';
import { formatarTelefone, normalizarTelefone } from './validators.js';
import { linkWhatsApp } from './mensagens.js';
import { validarRepresentante } from './representantes-regras.js';

export function criarRepresentantes(raiz, { membros, onMudou }) {
  let painel = [];
  let editando = null; // id do representante no formulário ('novo' = cadastro novo)

  async function render() {
    raiz.innerHTML = '<div class="text-center py-5"><div class="spinner-border text-primary" role="status"></div></div>';
    try {
      if (MODO_LOCAL) await garantirFinanceiro();
      painel = await dados.painelRepresentantes();
    } catch (erro) {
      raiz.innerHTML = `<div class="alert alert-danger">${escapeHtml(mensagemDeErro(erro, 'Carregar representantes'))}</div>`;
      return;
    }
    desenhar();
  }

  function desenhar() {
    const soma = (campo) => painel.reduce((a, r) => a + r[campo], 0);
    raiz.innerHTML = `
      <div class="kpis mb-3">
        ${kpi('Representantes', painel.length, `${painel.filter((r) => r.user_id).length} com login`)}
        ${kpi('Leads com eles', soma('ativos'), `${soma('fechados')} fechados`)}
        ${kpi('Vendas trazidas', formatarMoeda(soma('vendas')), 'pelas notas fiscais')}
        ${kpi('Comissão a pagar', formatarMoeda(soma('aPagar')), `${formatarMoeda(soma('pago'))} já pagos`, soma('aPagar') ? 'text-warning' : '')}
      </div>

      <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
        <h2 class="h5 mb-0 me-auto">Equipe de vendas</h2>
        <a class="btn btn-sm btn-outline-secondary" href="financeiro.html" title="Lançar e marcar comissões pagas na aba Comissões do financeiro">
          <i class="bi bi-cash-coin me-1" aria-hidden="true"></i>Pagar comissões
        </a>
        <button type="button" class="btn btn-sm btn-primary" data-rep-novo>
          <i class="bi bi-person-plus me-1" aria-hidden="true"></i>Novo representante
        </button>
      </div>

      ${editando === 'novo' ? formulario(null) : ''}

      ${painel.length ? `<div class="grade-reps">${painel.map(cartao).join('')}</div>` : (editando === 'novo' ? '' : `
        <div class="card"><div class="card-body text-center py-5">
          <i class="bi bi-people fs-1 text-body-secondary" aria-hidden="true"></i>
          <p class="fw-semibold mt-2 mb-1">Nenhum representante ainda.</p>
          <p class="text-body-secondary small mb-3">Cadastre quem vai vender com vocês, com a % de comissão combinada.</p>
          <button type="button" class="btn btn-primary btn-sm" data-rep-novo><i class="bi bi-person-plus me-1" aria-hidden="true"></i>Cadastrar o primeiro</button>
        </div></div>`)}

      <p class="small text-body-secondary mt-3 mb-0">
        <b>Como funciona:</b> o representante entra no CRM com o login dele e vê só os leads dele, monta propostas e acompanha as comissões.
        A comissão nasce quando vocês lançam a nota fiscal do cliente e escolhem o representante na aba <b>Comissões</b> do financeiro.
        ${MODO_LOCAL ? '<br><b>Modo local:</b> para aparecer um login, a pessoa precisa entrar uma vez neste navegador com o e-mail dela.' : ''}
      </p>`;
    ligar();
  }

  const kpi = (rotulo, valor, detalhe = '', classe = '') => `
    <div class="kpi"><span class="kpi-rotulo">${rotulo}</span><b class="kpi-valor ${classe}">${valor}</b>
    <span class="kpi-detalhe">${detalhe}</span></div>`;

  function cartao(r) {
    if (editando === r.id) return formulario(r);
    const tel = normalizarTelefone(r.tel);
    const iniciais = r.nome.split(/\s+/).slice(0, 2).map((p) => p[0] ?? '').join('').toUpperCase();
    return `
      <article class="card card-rep">
        <div class="card-body">
          <div class="d-flex align-items-start gap-3 mb-3">
            <span class="avatar-rep" aria-hidden="true">${escapeHtml(iniciais)}</span>
            <div class="flex-grow-1 min-w-0">
              <h3 class="h6 mb-0 text-truncate">${escapeHtml(r.nome)}</h3>
              <div class="small text-body-secondary">${r.tel ? escapeHtml(tel ? formatarTelefone(tel) : r.tel) : 'Sem telefone'}</div>
            </div>
            <span class="badge rounded-pill text-bg-primary" title="Comissão combinada">${String(r.pct).replace('.', ',')}%</span>
          </div>
          <div class="small mb-3">
            ${r.login
              ? `<i class="bi bi-person-check text-success me-1" aria-hidden="true"></i>Entra como <b>${escapeHtml(r.login)}</b>`
              : '<i class="bi bi-person-dash text-warning me-1" aria-hidden="true"></i>Sem login no CRM'}
          </div>
          <dl class="numeros-rep">
            <div><dt>Leads ativos</dt><dd>${r.ativos}</dd></div>
            <div><dt>Fechados</dt><dd>${r.fechados}</dd></div>
            <div><dt>Vendas</dt><dd>${formatarMoeda(r.vendas)}</dd></div>
            <div><dt>A pagar</dt><dd class="${r.aPagar ? 'text-warning' : ''}">${formatarMoeda(r.aPagar)}</dd></div>
          </dl>
          <div class="d-flex flex-wrap gap-2 mt-3">
            ${tel ? `<a class="btn btn-sm btn-whats" href="${linkWhatsApp(tel)}" target="_blank" rel="noopener"><i class="bi bi-whatsapp me-1" aria-hidden="true"></i>WhatsApp</a>` : ''}
            <button type="button" class="btn btn-sm btn-outline-secondary" data-rep-editar="${escapeHtml(r.id)}"><i class="bi bi-pencil me-1" aria-hidden="true"></i>Editar</button>
            <button type="button" class="btn btn-sm btn-outline-secondary ms-auto" data-rep-excluir="${escapeHtml(r.id)}"
              ${r.temComissao ? 'disabled title="Tem comissão lançada: não pode ser apagado"' : 'title="Apagar representante"'}
              aria-label="Apagar ${escapeHtml(r.nome)}"><i class="bi bi-trash" aria-hidden="true"></i></button>
          </div>
        </div>
      </article>`;
  }

  function formulario(r) {
    // Logins que podem ser ligados: representantes sem cadastro, ou o próprio
    const livres = membros().filter((m) => m.papel !== 'socio'
      && (!painel.some((p) => p.user_id === m.user_id) || m.user_id === r?.user_id));
    return `
      <form class="card card-rep card-rep-form mb-3" data-rep-form="${r ? escapeHtml(r.id) : 'novo'}" novalidate>
        <div class="card-body">
          <h3 class="h6 mb-3">${r ? 'Editar representante' : 'Novo representante'}</h3>
          <div class="row g-2">
            <div class="col-sm-6">
              <label class="form-label small" for="rep-nome">Nome</label>
              <input class="form-control form-control-sm" id="rep-nome" name="nome" maxlength="80" required value="${escapeHtml(r?.nome ?? '')}">
              <div class="invalid-feedback"></div>
            </div>
            <div class="col-sm-3">
              <label class="form-label small" for="rep-tel">Telefone</label>
              <input class="form-control form-control-sm" id="rep-tel" name="tel" type="tel" maxlength="30" value="${escapeHtml(r?.tel ?? '')}">
            </div>
            <div class="col-sm-3">
              <label class="form-label small" for="rep-pct">% de comissão</label>
              <input class="form-control form-control-sm" id="rep-pct" name="pct" type="text" inputmode="decimal" maxlength="5" placeholder="Ex.: 5 ou 7,5" required value="${r ? String(r.pct).replace('.', ',') : ''}">
              <div class="invalid-feedback"></div>
            </div>
            <div class="col-12">
              <label class="form-label small" for="rep-login">Login no CRM</label>
              <select class="form-select form-select-sm" id="rep-login" name="login">
                <option value="">Sem login por enquanto</option>
                ${livres.map((m) => `<option value="${escapeHtml(m.user_id)}" ${m.user_id === r?.user_id ? 'selected' : ''}>${escapeHtml(m.nome)} · ${escapeHtml(m.email ?? '')}</option>`).join('')}
              </select>
              <div class="form-text">${livres.length ? 'Com login, ele vê os leads dele e as comissões dele.' : 'Ninguém disponível: a pessoa precisa ter entrado no CRM pelo menos uma vez.'}</div>
            </div>
          </div>
          <div class="d-flex gap-2 mt-3">
            <button type="submit" class="btn btn-sm btn-primary"><i class="bi bi-check-lg me-1" aria-hidden="true"></i>Salvar</button>
            <button type="button" class="btn btn-sm btn-outline-secondary" data-rep-cancelar>Cancelar</button>
          </div>
        </div>
      </form>`;
  }

  function ligar() {
    raiz.querySelectorAll('[data-rep-novo]').forEach((b) => b.addEventListener('click', () => {
      editando = 'novo';
      desenhar();
      raiz.querySelector('#rep-nome')?.focus();
    }));
    raiz.querySelectorAll('[data-rep-editar]').forEach((b) => b.addEventListener('click', () => {
      editando = b.dataset.repEditar;
      desenhar();
      raiz.querySelector('#rep-nome')?.focus();
    }));
    raiz.querySelector('[data-rep-cancelar]')?.addEventListener('click', () => { editando = null; desenhar(); });
    raiz.querySelector('[data-rep-form]')?.addEventListener('submit', salvar);
    raiz.querySelectorAll('[data-rep-excluir]').forEach((b) => b.addEventListener('click', () => excluir(b.dataset.repExcluir)));
  }

  async function salvar(ev) {
    ev.preventDefault();
    const f = ev.currentTarget;
    const id = f.dataset.repForm === 'novo' ? null : f.dataset.repForm;
    const existentes = Object.fromEntries(painel.map((p) => [p.id, { nome: p.nome }]));
    const v = validarRepresentante({ nome: f.nome.value, tel: f.tel.value, pct: f.pct.value }, existentes, id);
    for (const campo of ['nome', 'pct']) {
      f[campo].classList.toggle('is-invalid', Boolean(v.erros[campo]));
      f[campo].nextElementSibling.textContent = v.erros[campo] ?? '';
    }
    if (!v.valido) return f.querySelector('.is-invalid')?.focus();

    const restaurar = carregando(f.querySelector('[type="submit"]'));
    try {
      await dados.salvarRepresentante({ id, ...v.dados, userId: f.login.value || null });
      editando = null;
      toast(id ? 'Representante atualizado.' : 'Representante cadastrado.', 'sucesso');
      await onMudou();
      await render();
    } catch (erro) {
      toast(mensagemDeErro(erro, 'Salvar representante'), 'erro');
      restaurar();
    }
  }

  async function excluir(id) {
    const r = painel.find((p) => p.id === id);
    if (!r) return;
    const ok = await confirmar({
      titulo: 'Apagar representante',
      mensagem: `Apagar ${r.nome}? ${r.login ? 'O login dele continua existindo, mas deixa de ver comissões.' : ''}`,
      textoBotao: 'Apagar',
      perigo: true,
    });
    if (!ok) return;
    try {
      await dados.excluirRepresentante(id);
      toast('Representante apagado.', 'sucesso');
      await onMudou();
      await render();
    } catch (erro) {
      toast(mensagemDeErro(erro, 'Apagar representante'), 'erro');
    }
  }

  return { render };
}
