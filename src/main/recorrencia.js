'use strict';

const { RRule } = require('rrule');
const {
  chaveData,
  criarData,
  somarDias,
  ehFeriado,
  ehFimDeSemana,
  nomeDoFeriado,
} = require('./feriados');

/**
 * Motor de datas do app. Funciona em DUAS ETAPAS separadas, e é essa separação que
 * torna tudo testável:
 *
 *   1. DATA TEÓRICA  → só a regra RRULE (RFC 5545), calculada pela lib `rrule`
 *   2. DATA EFETIVA  → nossa camada de antecipação por fim de semana / feriado
 *
 * A RFC 5545 não tem o conceito de "antecipar para dia útil". Essa camada é nossa, e
 * fica fora da lib de propósito.
 *
 * CUIDADO CENTRAL: a lib `rrule` opera em UTC. Para não sermos mordidos por isso — nem
 * por horário de verão — a RRULE aqui descreve SOMENTE DATAS (DTSTART na meia-noite UTC),
 * e o horário do aviso vive num campo separado (`aviso.hora`), aplicado no fim em horário
 * local. Assim `08:00` é sempre 08:00 no relógio da parede, em qualquer época do ano.
 */

/** Quantos dias a cascata pode andar procurando um dia útil antes de desistir. */
const MAX_VOLTAS = 10;

/** Folga para trás na busca: a antecipação pode puxar uma data futura para o passado. */
const FOLGA_DIAS = 15;

// ---------------------------------------------------------------------------
// Conversões entre "data local" e "data UTC" (o dialeto da lib rrule)
// ---------------------------------------------------------------------------

/** Converte 'AAAA-MM-DD' numa data LOCAL à meia-noite. (new Date('...') parsearia como UTC.) */
function parsearDataISO(texto) {
  const [ano, mes, dia] = String(texto).split('-').map(Number);
  return criarData(ano, mes, dia);
}

/** Data local → instante UTC da meia-noite do MESMO dia do calendário. */
function paraUtc(dataLocal) {
  return new Date(
    Date.UTC(dataLocal.getFullYear(), dataLocal.getMonth(), dataLocal.getDate(), 0, 0, 0, 0)
  );
}

/** Instante UTC devolvido pela rrule → data LOCAL à meia-noite do mesmo dia do calendário. */
function deUtc(dataUtc) {
  return criarData(dataUtc.getUTCFullYear(), dataUtc.getUTCMonth() + 1, dataUtc.getUTCDate());
}

// ---------------------------------------------------------------------------
// Etapa 1 — data teórica (RRULE pura)
// ---------------------------------------------------------------------------

/**
 * Monta o objeto RRule de um aviso. Um aviso sem `rrule` é uma ocorrência única
 * na própria data de início.
 */
function construirRegra(aviso) {
  if (!aviso || !aviso.dataInicio) return null;
  const dtstart = paraUtc(parsearDataISO(aviso.dataInicio));

  const texto = String(aviso.rrule || '').trim();
  if (!texto) return new RRule({ freq: RRule.DAILY, count: 1, dtstart });

  const opcoes = RRule.parseString(texto.toUpperCase().startsWith('RRULE:') ? texto : `RRULE:${texto}`);
  opcoes.dtstart = dtstart;
  return new RRule(opcoes);
}

/** A string RRULE é válida? Usado pelo modo avançado do formulário. */
function validarRRule(texto) {
  try {
    const limpo = String(texto || '').trim();
    if (!limpo) return { valida: true };
    const opcoes = RRule.parseString(limpo.toUpperCase().startsWith('RRULE:') ? limpo : `RRULE:${limpo}`);
    if (!opcoes.freq && opcoes.freq !== 0) return { valida: false, erro: 'Falta o campo FREQ.' };
    new RRule({ ...opcoes, dtstart: new Date(Date.UTC(2026, 0, 1)) }).all((d, i) => i < 1);
    return { valida: true };
  } catch (e) {
    return { valida: false, erro: e.message };
  }
}

// ---------------------------------------------------------------------------
// Etapa 2 — data efetiva (camada de antecipação, nossa)
// ---------------------------------------------------------------------------

/** Por que este dia não serve? null = é dia útil. */
function classificar(data, calendario, opcoesFeriado) {
  if (ehFimDeSemana(data)) return 'fimDeSemana';
  if (ehFeriado(data, calendario, opcoesFeriado)) return 'feriado';
  return null;
}

/**
 * Aplica a regra de fim de semana / feriado sobre uma data teórica.
 *
 * A DIREÇÃO é decidida pelo PRIMEIRO obstáculo e não muda mais durante a cascata.
 * Isso evita oscilação infinita quando as duas regras apontam para lados opostos
 * (ex.: feriado="adiar" numa sexta jogaria para sábado, e fim de semana="antecipar"
 * devolveria para sexta, de novo e de novo).
 *
 * @returns {{data: Date, ajustado: boolean, direcao: string|null, causas: string[], dias: number, excedeu: boolean}}
 */
function ajustarParaDiaUtil(dataTeorica, ajuste = {}, opcoes = {}) {
  const calendario = ajuste.calendario || 'bancario';
  const regraFimDeSemana = ajuste.fimDeSemana || 'antecipar';
  const regraFeriado = ajuste.feriado || 'antecipar';
  const opcoesFeriado = {
    quartaDeCinzasComoUtil: opcoes.quartaDeCinzasComoUtil !== false,
    personalizados: opcoes.feriadosPersonalizados || [],
  };

  const semAjuste = {
    data: dataTeorica,
    ajustado: false,
    direcao: null,
    causas: [],
    feriados: [],
    dias: 0,
    excedeu: false,
  };

  const primeira = classificar(dataTeorica, calendario, opcoesFeriado);
  if (!primeira) return semAjuste;

  const regra = primeira === 'fimDeSemana' ? regraFimDeSemana : regraFeriado;
  if (regra === 'manter') return semAjuste;

  const passo = regra === 'adiar' ? 1 : -1;
  const causas = new Set([primeira]);
  const feriados = new Set();

  // Guarda o NOME de cada feriado encontrado ao longo da cascata, não só o da data
  // teórica: quando um sábado é antecipado e esbarra no Dia do Trabalho da sexta, quem
  // explica o deslocamento é o feriado da sexta. Feriado municipal não tem nome
  // cadastrado e simplesmente não entra na lista.
  const anotarFeriado = (data) => {
    const nome = nomeDoFeriado(data);
    if (nome) feriados.add(nome);
  };
  if (primeira === 'feriado') anotarFeriado(dataTeorica);

  let atual = dataTeorica;

  for (let volta = 1; volta <= MAX_VOLTAS; volta++) {
    atual = somarDias(atual, passo);
    const causa = classificar(atual, calendario, opcoesFeriado);
    if (!causa) {
      return {
        data: atual,
        ajustado: true,
        direcao: passo === -1 ? 'antecipado' : 'adiado',
        causas: [...causas],
        feriados: [...feriados],
        dias: volta,
        excedeu: false,
      };
    }
    causas.add(causa);
    if (causa === 'feriado') anotarFeriado(atual);
  }

  // Trava de segurança: 10 dias seguidos sem dia útil não existe no calendário
  // brasileiro. Se acontecer, devolve a data teórica em vez de travar o app.
  return { ...semAjuste, causas: [...causas], feriados: [...feriados], excedeu: true };
}

// ---------------------------------------------------------------------------
// União das duas etapas
// ---------------------------------------------------------------------------

/** Monta uma ocorrência completa a partir de uma data teórica em UTC. */
function montarOcorrencia(aviso, dataTeoricaUtc, opcoes) {
  const dataTeorica = deUtc(dataTeoricaUtc);
  const ajuste = ajustarParaDiaUtil(dataTeorica, aviso.ajuste, opcoes);
  const dataEfetiva = ajuste.data;

  const [hora, minuto] = String(aviso.hora || '09:00').split(':').map(Number);
  const instante = new Date(
    dataEfetiva.getFullYear(),
    dataEfetiva.getMonth(),
    dataEfetiva.getDate(),
    hora || 0,
    minuto || 0,
    0,
    0
  );

  return {
    avisoId: aviso.id,
    dataTeorica,
    dataEfetiva,
    instante,
    chaveTeorica: chaveData(dataTeorica),
    chaveEfetiva: chaveData(dataEfetiva),
    ajustado: ajuste.ajustado,
    direcao: ajuste.direcao,
    causas: ajuste.causas,
    feriados: ajuste.feriados,
    diasDeslocados: ajuste.dias,
  };
}

/**
 * As próximas N ocorrências de um aviso a partir de um instante.
 *
 * A busca começa com FOLGA_DIAS para trás de propósito: uma data teórica futura pode ser
 * antecipada para uma data já passada (hoje é sábado 09, o aviso é dia 10 domingo, a
 * antecipação levaria para sexta 08 — que já foi). Sem a folga, o caminho inverso também
 * falharia: perderíamos uma ocorrência ainda por vir cuja data teórica já passou.
 */
function proximasOcorrencias(aviso, apartirDe = new Date(), quantidade = 5, opcoes = {}) {
  if (!aviso || aviso.ativo === false) return [];
  const regra = construirRegra(aviso);
  if (!regra) return [];

  const encontradas = [];
  const vistos = new Set();
  const alvo = quantidade + 5; // colhe a mais para o sort final não cortar errado

  let cursor = paraUtc(somarDias(apartirDe, -FOLGA_DIAS));
  cursor = new Date(cursor.getTime() - 1); // `after` é exclusivo

  const maxIteracoes = alvo * 40 + 400;
  for (let i = 0; i < maxIteracoes && encontradas.length < alvo; i++) {
    const teoricaUtc = regra.after(cursor, false);
    if (!teoricaUtc) break; // COUNT ou UNTIL esgotado
    cursor = teoricaUtc;

    const oc = montarOcorrencia(aviso, teoricaUtc, opcoes);
    if (oc.instante < apartirDe) continue; // antecipação caiu no passado
    if (vistos.has(oc.chaveEfetiva)) continue; // duas teóricas colapsaram no mesmo dia
    vistos.add(oc.chaveEfetiva);
    encontradas.push(oc);
  }

  encontradas.sort((a, b) => a.instante - b.instante);
  return encontradas.slice(0, quantidade);
}

/**
 * Todas as ocorrências cujo instante caia em [de, ate].
 * Usado pela grade do calendário e pela recuperação de avisos perdidos do agendador.
 */
function ocorrenciasNoIntervalo(aviso, de, ate, opcoes = {}) {
  if (!aviso || aviso.ativo === false) return [];
  const regra = construirRegra(aviso);
  if (!regra) return [];

  // Folga dos dois lados: o ajuste move a data, então uma teórica de fora do
  // intervalo pode ter efetiva dentro dele, e vice-versa.
  const inicioBusca = paraUtc(somarDias(de, -FOLGA_DIAS));
  const fimBusca = paraUtc(somarDias(ate, FOLGA_DIAS));

  const vistos = new Set();
  const resultado = [];

  for (const teoricaUtc of regra.between(inicioBusca, fimBusca, true)) {
    const oc = montarOcorrencia(aviso, teoricaUtc, opcoes);
    if (oc.instante < de || oc.instante > ate) continue;
    if (vistos.has(oc.chaveEfetiva)) continue;
    vistos.add(oc.chaveEfetiva);
    resultado.push(oc);
  }

  resultado.sort((a, b) => a.instante - b.instante);
  return resultado;
}

// ---------------------------------------------------------------------------
// Descrição legível em português
// ---------------------------------------------------------------------------

const DIAS_SEMANA = {
  MO: 'segunda-feira',
  TU: 'terça-feira',
  WE: 'quarta-feira',
  TH: 'quinta-feira',
  FR: 'sexta-feira',
  SA: 'sábado',
  SU: 'domingo',
};

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

const ORDINAIS = { 1: 'primeira', 2: 'segunda', 3: 'terceira', 4: 'quarta', 5: 'quinta' };

/** Campos da RRULE que o descritor sabe traduzir. Qualquer outro derruba para a regra crua. */
const CAMPOS_DESCRITIVEIS = new Set([
  'FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'COUNT', 'UNTIL', 'WKST',
]);

/** Quebra 'FREQ=MONTHLY;BYDAY=2TU' num objeto de partes. */
function partesDaRRule(texto) {
  const limpo = String(texto || '').trim().replace(/^RRULE:/i, '');
  const partes = {};
  for (const pedaco of limpo.split(';')) {
    const [chave, valor] = pedaco.split('=');
    if (chave && valor) partes[chave.toUpperCase()] = valor.toUpperCase();
  }
  return partes;
}

function listarEmPortugues(itens) {
  if (itens.length === 0) return '';
  if (itens.length === 1) return itens[0];
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

/**
 * Frase em português para uma RRULE.
 *
 * Descritor próprio em vez do `toText()` da lib: o pt-BR não vem pronto nela e a montagem
 * de frase é pensada em inglês, então regras compostas saem tortas. Aqui a frase sai certa
 * para tudo que os presets geram; o que fugir disso devolve a própria RRULE, que é honesto
 * e nunca engana o usuário.
 */
function descrever(aviso) {
  const texto = String(aviso.rrule || '').trim();
  if (!texto) return 'uma única vez';

  const p = partesDaRRule(texto);

  // Se aparecer qualquer campo fora do que sabemos descrever (BYSETPOS, BYWEEKNO,
  // BYYEARDAY…), devolve a RRULE crua. Uma frase aproximada seria pior que nenhuma:
  // o usuário confiaria numa descrição que não corresponde à regra.
  if (Object.keys(p).some((chave) => !CAMPOS_DESCRITIVEIS.has(chave))) return texto;

  const intervalo = Number(p.INTERVAL || 1);
  let frase;

  switch (p.FREQ) {
    case 'DAILY':
      frase = intervalo === 1 ? 'todos os dias' : `a cada ${intervalo} dias`;
      break;

    case 'WEEKLY': {
      const dias = (p.BYDAY || '').split(',').filter(Boolean);
      const uteis = ['MO', 'TU', 'WE', 'TH', 'FR'];
      const soDiasUteis = dias.length === 5 && uteis.every((d) => dias.includes(d));

      if (soDiasUteis) frase = 'de segunda a sexta';
      else if (dias.length > 0) {
        const nomes = dias.map((d) => DIAS_SEMANA[d]).filter(Boolean);
        frase = `toda ${listarEmPortugues(nomes)}`;
      } else frase = 'toda semana';

      if (intervalo > 1) frase += `, a cada ${intervalo} semanas`;
      break;
    }

    case 'MONTHLY': {
      if (p.BYMONTHDAY) {
        const dia = Number(p.BYMONTHDAY);
        frase = dia === -1 ? 'no último dia do mês' : `todo dia ${dia}`;
      } else if (p.BYDAY) {
        const casado = /^(-?\d+)([A-Z]{2})$/.exec(p.BYDAY);
        if (!casado) return texto; // ex.: BYDAY=MO,TU num FREQ=MONTHLY — não arriscamos a frase
        const [, ordem, sigla] = casado;
        const nome = DIAS_SEMANA[sigla];
        frase = Number(ordem) === -1
          ? `na última ${nome} do mês`
          : `na ${ORDINAIS[Number(ordem)] || `${ordem}ª`} ${nome} do mês`;
      } else frase = 'todo mês';

      if (intervalo > 1) frase += `, a cada ${intervalo} meses`;
      break;
    }

    case 'YEARLY': {
      if (p.BYMONTH && p.BYMONTHDAY) {
        frase = `todo dia ${Number(p.BYMONTHDAY)} de ${MESES[Number(p.BYMONTH) - 1]}`;
      } else frase = 'todo ano';
      if (intervalo > 1) frase += `, a cada ${intervalo} anos`;
      break;
    }

    default:
      return texto; // regra exótica: mostra a RRULE crua em vez de traduzir errado
  }

  if (p.COUNT) frase += `, por ${p.COUNT} ${Number(p.COUNT) === 1 ? 'vez' : 'vezes'}`;
  if (p.UNTIL) {
    const casado = /^(\d{4})(\d{2})(\d{2})/.exec(p.UNTIL);
    if (casado) frase += `, até ${casado[3]}/${casado[2]}/${casado[1]}`;
  }
  return frase;
}

/** Explica o ajuste aplicado, para a legenda embaixo da data na tela. */
function descreverAjuste(ocorrencia) {
  if (!ocorrencia.ajustado) return null;
  const causas = ocorrencia.causas || [];
  const rotulos = [];
  if (causas.includes('fimDeSemana')) rotulos.push('fim de semana');
  if (causas.includes('feriado')) {
    const nomes = ocorrencia.feriados || [];
    rotulos.push(nomes.length ? listarEmPortugues(nomes) : 'feriado');
  }
  return `${ocorrencia.direcao} (${listarEmPortugues(rotulos)})`;
}

// ---------------------------------------------------------------------------
// Presets — o formulário monta a RRULE a partir daqui
// ---------------------------------------------------------------------------

const SIGLAS_SEMANA = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * Constrói a string RRULE a partir das escolhas do formulário.
 * @param {object} escolha
 * @param {string} escolha.tipo  unico|diario|diasUteis|semanal|mensal|ultimoDia|nEsimo|anual|personalizado
 */
function montarRRule(escolha = {}) {
  const { tipo, intervalo = 1, diasSemana = [], diaDoMes = 1, ordem = 1, diaSemana = 1 } = escolha;
  const sufixo = [];
  if (escolha.count) sufixo.push(`COUNT=${escolha.count}`);
  if (escolha.until) sufixo.push(`UNTIL=${String(escolha.until).replace(/-/g, '')}T000000Z`);
  const fim = sufixo.length ? `;${sufixo.join(';')}` : '';
  const passo = intervalo > 1 ? `;INTERVAL=${intervalo}` : '';

  switch (tipo) {
    case 'unico':
      return '';
    case 'diario':
      return `FREQ=DAILY${passo}${fim}`;
    case 'diasUteis':
      return `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR${fim}`;
    case 'semanal': {
      const dias = (diasSemana.length ? diasSemana : [1]).map((d) => SIGLAS_SEMANA[d]).join(',');
      return `FREQ=WEEKLY;BYDAY=${dias}${passo}${fim}`;
    }
    case 'mensal':
      return `FREQ=MONTHLY;BYMONTHDAY=${diaDoMes}${passo}${fim}`;
    case 'ultimoDia':
      return `FREQ=MONTHLY;BYMONTHDAY=-1${passo}${fim}`;
    case 'nEsimo':
      return `FREQ=MONTHLY;BYDAY=${ordem}${SIGLAS_SEMANA[diaSemana]}${passo}${fim}`;
    case 'anual': {
      const [, mes, dia] = String(escolha.dataInicio || '2026-01-01').split('-');
      return `FREQ=YEARLY;BYMONTH=${Number(mes)};BYMONTHDAY=${Number(dia)}${passo}${fim}`;
    }
    case 'personalizado':
      return String(escolha.rrule || '').trim();
    default:
      return '';
  }
}

module.exports = {
  MAX_VOLTAS,
  FOLGA_DIAS,
  parsearDataISO,
  paraUtc,
  deUtc,
  construirRegra,
  validarRRule,
  ajustarParaDiaUtil,
  montarOcorrencia,
  proximasOcorrencias,
  ocorrenciasNoIntervalo,
  descrever,
  descreverAjuste,
  montarRRule,
};
