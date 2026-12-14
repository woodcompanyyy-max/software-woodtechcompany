// Testes de comissões do representante (função pura; nada é gravado).
import { teste, igual, igualProfundo } from './harness.js';
import { resumoComissoes } from '../js/representantes-regras.js';

teste('Comissões: soma a receber, recebido e total', () => {
  const lista = [
    { valor: 50, pago: false },
    { valor: 120.5, pago: true },
    { valor: '30', pago: false },
  ];
  igualProfundo(resumoComissoes(lista), { aReceber: 80, recebido: 120.5, total: 200.5 });
  igualProfundo(resumoComissoes([]), { aReceber: 0, recebido: 0, total: 0 });
  igual(resumoComissoes([{ valor: null, pago: false }]).total, 0, 'valor vazio conta como zero');
});

import { montarPainelRepresentantes, validarRepresentante } from '../js/representantes-regras.js';

teste('Representantes: junta cadastro, login, leads, vendas e comissões', () => {
  const painel = montarPainelRepresentantes({
    reps: { r1: { nome: 'Zé', tel: '11999999999', pct: 5 }, r2: { nome: 'Ana', tel: '', pct: '10' } },
    notas: { n1: { valor: 1000 }, n2: { valor: 2000 } },
    lancamentos: {
      c1: { cat: 'comissao', rep: 'r1', ref: 'n1', valor: 50, pago: true },
      c2: { cat: 'comissao', rep: 'r1', ref: 'n2', valor: 100, pago: false },
      x: { cat: 'receita', valor: 1000 },
    },
    membros: [{ user_id: 'u1', email: 'ze@x.com', representante_id: 'r1' }],
    leads: [
      { vendedor_id: 'u1', etapa: 'Novo' }, { vendedor_id: 'u1', etapa: 'Fechado' },
      { vendedor_id: 'u1', etapa: 'Perdido' }, { vendedor_id: 'u2', etapa: 'Novo' },
    ],
  });
  igualProfundo(painel.map((r) => r.nome), ['Ana', 'Zé'], 'ordem alfabética');
  const ze = painel[1];
  igual(ze.login, 'ze@x.com');
  igualProfundo([ze.leads, ze.ativos, ze.fechados], [3, 1, 1]);
  igualProfundo([ze.vendas, ze.comissao, ze.aPagar, ze.pago], [3000, 150, 100, 50]);
  igual(ze.temComissao, true);
  igualProfundo([painel[0].user_id, painel[0].pct, painel[0].temComissao], [null, 10, false]);
});

teste('Representantes: validação do cadastro', () => {
  const existentes = { r1: { nome: 'Zé Silva' } };
  igual(validarRepresentante({ nome: ' Ana ', tel: '', pct: '7,5' }, existentes).dados.pct, 7.5);
  igual(validarRepresentante({ nome: ' Ana ', tel: '', pct: '5' }, existentes).dados.nome, 'Ana');
  igual(validarRepresentante({ nome: '', pct: '5' }).erros.nome, 'Informe o nome.');
  igual(validarRepresentante({ nome: 'zé silva', pct: '5' }, existentes).valido, false, 'nome repetido');
  igual(validarRepresentante({ nome: 'Zé Silva', pct: '5' }, existentes, 'r1').valido, true, 'editar o próprio');
  igual(validarRepresentante({ nome: 'Ana', pct: '' }).valido, false, '% obrigatória');
  igual(validarRepresentante({ nome: 'Ana', pct: '120' }).valido, false, '% acima de 100');
});
