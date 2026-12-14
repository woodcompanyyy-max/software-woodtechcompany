// "Minhas comissões": o representante vê só as dele (vêm das notas fiscais lançadas pelos sócios no financeiro).
import * as dados from './dados.js';
import { mensagemDeErro } from './supabase.js';
import { escapeHtml, formatarMoeda } from './ui.js';
import { formatarDataBr } from './validators.js';
import { resumoComissoes } from './representantes-regras.js';

export { resumoComissoes } from './representantes-regras.js';

export function criarComissoes() {
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('modal-comissoes'));
  const corpo = document.getElementById('comissoes-corpo');

  async function abrir() {
    corpo.innerHTML = '<div class="text-center py-4"><div class="spinner-border text-primary" role="status"></div></div>';
    modal.show();
    try {
      render(await dados.listarComissoes());
    } catch (erro) {
      corpo.innerHTML = `<div class="alert alert-danger">${escapeHtml(mensagemDeErro(erro, 'Carregar comissões'))}</div>`;
    }
  }

  function render(lista) {
    const r = resumoComissoes(lista);
    const kpi = (titulo, valor, classe = '') => `
      <div class="kpi"><span class="kpi-rotulo">${titulo}</span><b class="kpi-valor ${classe}">${formatarMoeda(valor)}</b></div>`;
    corpo.innerHTML = `
      <div class="kpis mb-3">
        ${kpi('A receber', r.aReceber, 'text-warning')}
        ${kpi('Já recebido', r.recebido, 'text-success')}
        ${kpi('Total', r.total)}
      </div>
      ${lista.length ? `
        <div class="table-responsive">
          <table class="table table-sm align-middle mb-0">
            <thead><tr><th>Data</th><th>Cliente</th><th class="text-end">Nota</th><th class="text-end">%</th><th class="text-end">Comissão</th><th>Situação</th></tr></thead>
            <tbody>
              ${lista.map((c) => `
                <tr>
                  <td>${escapeHtml(formatarDataBr(String(c.data).slice(0, 10)))}</td>
                  <td>${escapeHtml(c.cliente ?? c.descricao ?? '')}${c.nota_numero ? `<div class="small text-body-secondary">NF ${escapeHtml(c.nota_numero)}</div>` : ''}</td>
                  <td class="text-end">${c.nota_valor !== null ? formatarMoeda(c.nota_valor) : '—'}</td>
                  <td class="text-end">${c.pct !== null ? `${String(c.pct).replace('.', ',')}%` : '—'}</td>
                  <td class="text-end fw-semibold">${formatarMoeda(c.valor)}</td>
                  <td>${c.pago ? '<span class="badge text-bg-success">Paga</span>' : '<span class="badge text-bg-warning">A receber</span>'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`
        : `<p class="text-body-secondary mb-0">Nenhuma comissão ainda. Ela aparece aqui quando a nota fiscal do cliente
           que você trouxe for lançada pelos sócios.</p>`}`;
  }

  return { abrir };
}
