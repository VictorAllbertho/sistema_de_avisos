'use strict';

/**
 * Testes do motor de datas. Node puro, sem framework e sem abrir o Electron.
 *   npm test
 *
 * Cada bloco corresponde a uma linha da tabela de casos-limite do plano. São os casos
 * que quebram esse tipo de sistema em produção — e como o app se atualiza sozinho, um
 * erro aqui chegaria em todas as máquinas sem ninguém por perto para consertar.
 */

const {
  domingoDePascoa,
  diasNaoUteis,
  ehQuartaDeCinzas,
  chaveData,
  criarData,
} = require('../src/main/feriados');

const {
  proximasOcorrencias,
  ocorrenciasNoIntervalo,
  ajustarParaDiaUtil,
  descrever,
  descreverAjuste,
  montarRRule,
  validarRRule,
} = require('../src/main/recorrencia');

// ---------------------------------------------------------------------------

let passou = 0;
const falhas = [];
let grupoAtual = '';

function grupo(nome) {
  grupoAtual = nome;
  console.log(`\n\x1b[1m${nome}\x1b[0m`);
}

function ok(descricao, obtido, esperado) {
  const a = JSON.stringify(obtido);
  const b = JSON.stringify(esperado);
  if (a === b) {
    passou++;
    console.log(`  \x1b[32m✓\x1b[0m ${descricao}`);
  } else {
    falhas.push({ grupo: grupoAtual, descricao, obtido: a, esperado: b });
    console.log(`  \x1b[31m✗\x1b[0m ${descricao}`);
    console.log(`      esperado: ${b}`);
    console.log(`      obtido:   ${a}`);
  }
}

/** Aviso mínimo para os testes. */
function aviso(extras = {}) {
  return {
    id: 'teste',
    titulo: 'Teste',
    hora: '08:00',
    dataInicio: '2026-01-01',
    ativo: true,
    ajuste: { calendario: 'bancario', fimDeSemana: 'antecipar', feriado: 'antecipar' },
    ...extras,
  };
}

const datas = (ocorrencias) => ocorrencias.map((o) => o.chaveEfetiva);

// ---------------------------------------------------------------------------
grupo('Páscoa pelo algoritmo de Meeus');

ok('Páscoa 2024', chaveData(domingoDePascoa(2024)), '2024-03-31');
ok('Páscoa 2025', chaveData(domingoDePascoa(2025)), '2025-04-20');
ok('Páscoa 2026', chaveData(domingoDePascoa(2026)), '2026-04-05');
ok('Páscoa 2027', chaveData(domingoDePascoa(2027)), '2027-03-28');
ok('Páscoa 2028', chaveData(domingoDePascoa(2028)), '2028-04-16');

// ---------------------------------------------------------------------------
grupo('Feriados móveis derivados da Páscoa');

const bancario2027 = diasNaoUteis(2027, 'bancario');
ok('Carnaval 2027 é 8 e 9 de fevereiro (segunda e terça)',
  ['2027-02-08', '2027-02-09'].every((d) => bancario2027.has(d)), true);

const bancario2026 = diasNaoUteis(2026, 'bancario');
ok('Corpus Christi 2026 é 4 de junho', bancario2026.has('2026-06-04'), true);
ok('Sexta-feira Santa 2026 é 3 de abril', bancario2026.has('2026-04-03'), true);

const civil2027 = diasNaoUteis(2027, 'civil');
ok('Carnaval NÃO é feriado no calendário civil', civil2027.has('2027-02-09'), false);
ok('Corpus Christi NÃO é feriado no calendário civil',
  diasNaoUteis(2026, 'civil').has('2026-06-04'), false);
ok('Sexta-feira Santa É feriado nos dois calendários',
  diasNaoUteis(2026, 'civil').has('2026-04-03'), true);
ok('Consciência Negra (Lei 14.759/2023) é feriado nacional',
  bancario2026.has('2026-11-20'), true);

ok('Quarta de cinzas 2026 é 18 de fevereiro', ehQuartaDeCinzas(criarData(2026, 2, 18)), true);
ok('Quarta de cinzas conta como dia útil por padrão', bancario2026.has('2026-02-18'), false);
ok('Quarta de cinzas vira não-útil se configurado',
  diasNaoUteis(2026, 'bancario', { quartaDeCinzasComoUtil: false }).has('2026-02-18'), true);

// ---------------------------------------------------------------------------
grupo('Civil × bancário — o teste que prova os dois calendários de uma vez');

// 09/02/2027 é terça de Carnaval.
const todoDia9 = { rrule: 'FREQ=MONTHLY;BYMONTHDAY=9', dataInicio: '2027-02-09' };
const partida2027 = new Date(2027, 0, 15);

ok('civil: mantém 09/02/2027, porque Carnaval não é feriado de lei',
  datas(proximasOcorrencias(
    aviso({ ...todoDia9, ajuste: { calendario: 'civil', fimDeSemana: 'antecipar', feriado: 'antecipar' } }),
    partida2027, 1
  )), ['2027-02-09']);

// Cascata: ter 9 carnaval → seg 8 carnaval → dom 7 → sáb 6 → SEXTA 5.
ok('bancário: cascata leva de 09/02 até sexta 05/02/2027',
  datas(proximasOcorrencias(
    aviso({ ...todoDia9, ajuste: { calendario: 'bancario', fimDeSemana: 'antecipar', feriado: 'antecipar' } }),
    partida2027, 1
  )), ['2027-02-05']);

// ---------------------------------------------------------------------------
grupo('Antecipação em fim de semana');

// 10/05/2026 é domingo.
const todoDia10 = aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=10', dataInicio: '2026-05-10' });
ok('domingo 10/05/2026 antecipa 2 dias para sexta 08/05',
  datas(proximasOcorrencias(todoDia10, new Date(2026, 3, 15), 1)), ['2026-05-08']);

const oc10 = proximasOcorrencias(todoDia10, new Date(2026, 3, 15), 1)[0];
ok('a data teórica é preservada para exibição', oc10.chaveTeorica, '2026-05-10');
ok('o ajuste é sinalizado', [oc10.ajustado, oc10.direcao, oc10.diasDeslocados], [true, 'antecipado', 2]);
ok('a legenda explica o ajuste', descreverAjuste(oc10), 'antecipado (fim de semana)');

// 02/05/2026 é sábado E 01/05 (Dia do Trabalho) é sexta — cascata de dois motivos.
const todoDia2 = aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=2', dataInicio: '2026-05-02' });
ok('sáb 02/05 → sex 01/05 é feriado → quinta 30/04',
  datas(proximasOcorrencias(todoDia2, new Date(2026, 3, 15), 1)), ['2026-04-30']);
ok('a legenda acumula os dois motivos',
  descreverAjuste(proximasOcorrencias(todoDia2, new Date(2026, 3, 15), 1)[0]),
  'antecipado (fim de semana e Dia do Trabalho)');

ok('adiar: sáb 02/05 → dom 03/05 → segunda 04/05',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=2', dataInicio: '2026-05-02',
      ajuste: { calendario: 'bancario', fimDeSemana: 'adiar', feriado: 'adiar' } }),
    new Date(2026, 3, 15), 1
  )), ['2026-05-04']);

ok('manter: não move nada, avisa no domingo mesmo',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=10', dataInicio: '2026-05-10',
      ajuste: { calendario: 'bancario', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 3, 15), 1
  )), ['2026-05-10']);

// ---------------------------------------------------------------------------
grupo('Direção da cascata é travada pelo primeiro obstáculo');

// Sexta feriado com feriado="adiar" cairia no sábado; se a direção pudesse mudar para
// "antecipar" por causa do fim de semana, voltaria para a sexta e oscilaria pra sempre.
const oscilacao = ajustarParaDiaUtil(
  criarData(2026, 5, 1), // sexta, Dia do Trabalho
  { calendario: 'bancario', fimDeSemana: 'antecipar', feriado: 'adiar' }
);
ok('feriado=adiar numa sexta segue adiando até segunda, sem oscilar',
  chaveData(oscilacao.data), '2026-05-04');
ok('a direção escolhida se mantém', oscilacao.direcao, 'adiado');

// ---------------------------------------------------------------------------
grupo('Antecipação que cai no passado');

// Sábado 09/05/2026. O aviso do dia 10 (domingo) anteciparia para sexta 08 — que já passou.
ok('descarta a ocorrência antecipada para o passado e vai para a próxima',
  datas(proximasOcorrencias(todoDia10, new Date(2026, 4, 9, 12, 0), 1)), ['2026-06-10']);

// ---------------------------------------------------------------------------
grupo('Regras mensais da RFC 5545');

ok('BYMONTHDAY=31 PULA os meses curtos (comportamento da RFC, não o intuitivo)',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=31', dataInicio: '2026-01-31',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 0, 1), 5
  )), ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-08-31']);

ok('BYMONTHDAY=-1 pega o último dia de TODO mês, inclusive fevereiro',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1', dataInicio: '2026-01-31',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 0, 1), 4
  )), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);

ok('BYDAY=-1FR pega a última sexta do mês',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYDAY=-1FR', dataInicio: '2026-01-01',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 0, 1), 3
  )), ['2026-01-30', '2026-02-27', '2026-03-27']);

ok('BYDAY=2TU pega a segunda terça do mês',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYDAY=2TU', dataInicio: '2026-01-01',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 0, 1), 3
  )), ['2026-01-13', '2026-02-10', '2026-03-10']);

// ---------------------------------------------------------------------------
grupo('Ano bissexto');

ok('29/02 anual só ocorre em anos bissextos',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', dataInicio: '2024-02-29',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2024, 0, 1), 2
  )), ['2024-02-29', '2028-02-29']);

// ---------------------------------------------------------------------------
grupo('Colapso de datas distintas no mesmo dia');

// Sábado e domingo, ambos antecipados, viram a MESMA sexta. Não pode duplicar.
ok('sábado e domingo antecipados viram uma só sexta',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=WEEKLY;BYDAY=SA,SU', dataInicio: '2026-06-06' }),
    new Date(2026, 5, 1), 3
  )), ['2026-06-05', '2026-06-12', '2026-06-19']);

// ---------------------------------------------------------------------------
grupo('Horário local é preservado (imune a horário de verão)');

const comHora = proximasOcorrencias(
  aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=15', dataInicio: '2026-01-15', hora: '08:30',
    ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
  new Date(2026, 0, 1), 12
);
ok('todas as ocorrências disparam às 08:30 no relógio da parede, o ano inteiro',
  comHora.every((o) => o.instante.getHours() === 8 && o.instante.getMinutes() === 30), true);

// ---------------------------------------------------------------------------
grupo('Intervalo (usado pelo calendário e pela recuperação de avisos perdidos)');

ok('lista as ocorrências dentro da janela pedida',
  datas(ocorrenciasNoIntervalo(
    aviso({ rrule: 'FREQ=WEEKLY;BYDAY=MO', dataInicio: '2026-06-01',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 5, 1), new Date(2026, 5, 30, 23, 59)
  )), ['2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29']);

// ---------------------------------------------------------------------------
grupo('Fim da recorrência');

ok('COUNT limita o número de ocorrências',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1;COUNT=3', dataInicio: '2026-07-01',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 5, 1), 10
  )), ['2026-07-01', '2026-08-01', '2026-09-01']);

ok('UNTIL encerra a recorrência na data marcada',
  datas(proximasOcorrencias(
    aviso({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20260901T000000Z', dataInicio: '2026-07-01',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 5, 1), 10
  )), ['2026-07-01', '2026-08-01', '2026-09-01']);

ok('aviso sem regra dispara uma única vez',
  datas(proximasOcorrencias(
    aviso({ rrule: '', dataInicio: '2026-07-15',
      ajuste: { calendario: 'civil', fimDeSemana: 'manter', feriado: 'manter' } }),
    new Date(2026, 5, 1), 5
  )), ['2026-07-15']);

ok('aviso desativado não gera ocorrência',
  proximasOcorrencias(aviso({ rrule: 'FREQ=DAILY', ativo: false }), new Date(2026, 0, 1), 3).length, 0);

// ---------------------------------------------------------------------------
grupo('Descrição em português');

const frase = (rrule) => descrever({ rrule });
ok('uma única vez', frase(''), 'uma única vez');
ok('todos os dias', frase('FREQ=DAILY'), 'todos os dias');
ok('a cada N dias', frase('FREQ=DAILY;INTERVAL=3'), 'a cada 3 dias');
ok('de segunda a sexta', frase('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'), 'de segunda a sexta');
ok('dias da semana escolhidos', frase('FREQ=WEEKLY;BYDAY=MO,WE,FR'),
  'toda segunda-feira, quarta-feira e sexta-feira');
ok('todo dia N', frase('FREQ=MONTHLY;BYMONTHDAY=10'), 'todo dia 10');
ok('último dia do mês', frase('FREQ=MONTHLY;BYMONTHDAY=-1'), 'no último dia do mês');
ok('N-ésimo dia da semana', frase('FREQ=MONTHLY;BYDAY=2TU'), 'na segunda terça-feira do mês');
ok('última sexta do mês', frase('FREQ=MONTHLY;BYDAY=-1FR'), 'na última sexta-feira do mês');
ok('anual com mês e dia', frase('FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15'), 'todo dia 15 de março');
ok('com COUNT', frase('FREQ=MONTHLY;BYMONTHDAY=5;COUNT=12'), 'todo dia 5, por 12 vezes');
ok('com UNTIL', frase('FREQ=MONTHLY;BYMONTHDAY=5;UNTIL=20271231T000000Z'),
  'todo dia 5, até 31/12/2027');
ok('regra exótica devolve a RRULE crua em vez de traduzir errado',
  frase('FREQ=MONTHLY;BYSETPOS=3;BYDAY=MO,TU,WE'), 'FREQ=MONTHLY;BYSETPOS=3;BYDAY=MO,TU,WE');

// ---------------------------------------------------------------------------
grupo('Presets do formulário → RRULE');

ok('mensal', montarRRule({ tipo: 'mensal', diaDoMes: 10 }), 'FREQ=MONTHLY;BYMONTHDAY=10');
ok('último dia', montarRRule({ tipo: 'ultimoDia' }), 'FREQ=MONTHLY;BYMONTHDAY=-1');
ok('dias úteis', montarRRule({ tipo: 'diasUteis' }), 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
ok('n-ésimo dia da semana', montarRRule({ tipo: 'nEsimo', ordem: 2, diaSemana: 2 }),
  'FREQ=MONTHLY;BYDAY=2TU');
ok('semanal com intervalo', montarRRule({ tipo: 'semanal', diasSemana: [1, 3], intervalo: 2 }),
  'FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2');
ok('anual a partir da data de início',
  montarRRule({ tipo: 'anual', dataInicio: '2026-03-15' }), 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15');
ok('único devolve string vazia', montarRRule({ tipo: 'unico' }), '');

ok('valida uma RRULE correta', validarRRule('FREQ=MONTHLY;BYMONTHDAY=10').valida, true);
ok('recusa uma RRULE sem FREQ', validarRRule('BYMONTHDAY=10').valida, false);

// ---------------------------------------------------------------------------

const total = passou + falhas.length;
console.log(`\n${'─'.repeat(60)}`);
if (falhas.length === 0) {
  console.log(`\x1b[32m\x1b[1m✓ ${passou}/${total} testes passaram\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m\x1b[1m✗ ${falhas.length} de ${total} testes falharam\x1b[0m`);
  for (const f of falhas) console.log(`  · [${f.grupo}] ${f.descricao}`);
  console.log('');
  process.exit(1);
}
