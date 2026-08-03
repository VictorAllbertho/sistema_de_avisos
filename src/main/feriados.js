'use strict';

/**
 * Feriados brasileiros calculados offline — sem API, sem internet, determinístico.
 *
 * Dois calendários:
 *   civil    → só os feriados nacionais de lei
 *   bancario → civil + Carnaval (seg e ter) + Corpus Christi
 *
 * A distinção importa para o caso de uso principal do app. Para "pagar aluguel" o que
 * vale não é feriado nacional de lei, é dia útil bancário: Carnaval e Corpus Christi
 * fecham banco sem serem feriado federal.
 */

/** Chave canônica de um dia, em horário local. Formato AAAA-MM-DD. */
function chaveData(data) {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/** Cria uma data local a partir de ano/mês(1-12)/dia, sempre à meia-noite. */
function criarData(ano, mes, dia) {
  return new Date(ano, mes - 1, dia, 0, 0, 0, 0);
}

/** Soma dias a uma data, devolvendo uma nova instância. */
function somarDias(data, dias) {
  const r = new Date(data.getTime());
  r.setDate(r.getDate() + dias);
  return r;
}

/**
 * Domingo de Páscoa pelo algoritmo de Meeus/Butcher (calendário gregoriano).
 * Todos os feriados móveis brasileiros derivam desta data.
 */
function domingoDePascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return criarData(ano, mes, dia);
}

/** Feriados nacionais de data fixa. Presentes nos dois calendários. */
function feriadosFixos(ano) {
  return [
    { data: criarData(ano, 1, 1), nome: 'Confraternização Universal' },
    { data: criarData(ano, 4, 21), nome: 'Tiradentes' },
    { data: criarData(ano, 5, 1), nome: 'Dia do Trabalho' },
    { data: criarData(ano, 9, 7), nome: 'Independência do Brasil' },
    { data: criarData(ano, 10, 12), nome: 'Nossa Senhora Aparecida' },
    { data: criarData(ano, 11, 2), nome: 'Finados' },
    { data: criarData(ano, 11, 15), nome: 'Proclamação da República' },
    // Nacional desde a Lei 14.759/2023.
    { data: criarData(ano, 11, 20), nome: 'Consciência Negra' },
    { data: criarData(ano, 12, 25), nome: 'Natal' },
  ];
}

/** Feriados móveis, derivados da Páscoa. */
function feriadosMoveis(ano) {
  const pascoa = domingoDePascoa(ano);
  return [
    { data: somarDias(pascoa, -48), nome: 'Carnaval (segunda)', somenteBancario: true },
    { data: somarDias(pascoa, -47), nome: 'Carnaval (terça)', somenteBancario: true },
    { data: somarDias(pascoa, -46), nome: 'Quarta-feira de Cinzas', meioExpediente: true },
    { data: somarDias(pascoa, -2), nome: 'Sexta-feira Santa' },
    { data: somarDias(pascoa, 60), nome: 'Corpus Christi', somenteBancario: true },
  ];
}

const cacheFeriados = new Map();

/**
 * Lista completa de feriados de um ano, com nome e classificação.
 * O resultado é imutável e fica em cache — o cálculo roda uma vez por ano consultado.
 */
function feriadosDoAno(ano) {
  if (cacheFeriados.has(ano)) return cacheFeriados.get(ano);
  const lista = [...feriadosFixos(ano), ...feriadosMoveis(ano)]
    .map((f) => ({ ...f, chave: chaveData(f.data) }))
    .sort((a, b) => a.data - b.data);
  Object.freeze(lista);
  cacheFeriados.set(ano, lista);
  return lista;
}

const cacheNaoUteis = new Map();

/**
 * Conjunto de dias NÃO úteis do ano (só feriados — fim de semana é tratado à parte,
 * porque cada aviso tem sua própria regra de fim de semana).
 *
 * @param {number} ano
 * @param {'civil'|'bancario'} calendario
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.quartaDeCinzasComoUtil=true]  Quarta de cinzas é meio expediente
 *   bancário. Por padrão conta como dia útil e o app só exibe um selo de aviso na tela,
 *   em vez de embutir horário no cálculo de datas.
 * @param {string[]} [opcoes.personalizados=[]]  Feriados municipais, no formato AAAA-MM-DD.
 * @returns {Set<string>} chaves AAAA-MM-DD
 */
function diasNaoUteis(ano, calendario = 'bancario', opcoes = {}) {
  const { quartaDeCinzasComoUtil = true, personalizados = [] } = opcoes;
  const idCache = `${ano}|${calendario}|${quartaDeCinzasComoUtil}`;

  let base = cacheNaoUteis.get(idCache);
  if (!base) {
    base = new Set();
    for (const f of feriadosDoAno(ano)) {
      if (f.somenteBancario && calendario !== 'bancario') continue;
      if (f.meioExpediente && quartaDeCinzasComoUtil) continue;
      base.add(f.chave);
    }
    cacheNaoUteis.set(idCache, base);
  }

  // Os personalizados variam por configuração do usuário, então ficam fora do cache.
  if (personalizados.length === 0) return base;
  const comPersonalizados = new Set(base);
  for (const p of personalizados) {
    if (p && p.startsWith(`${ano}-`)) comPersonalizados.add(p);
  }
  return comPersonalizados;
}

/** O dia é feriado no calendário informado? */
function ehFeriado(data, calendario = 'bancario', opcoes = {}) {
  return diasNaoUteis(data.getFullYear(), calendario, opcoes).has(chaveData(data));
}

/** Sábado ou domingo? */
function ehFimDeSemana(data) {
  const d = data.getDay();
  return d === 0 || d === 6;
}

/** Nome do feriado naquele dia, ou null. Usado nas legendas da interface. */
function nomeDoFeriado(data) {
  const chave = chaveData(data);
  const achado = feriadosDoAno(data.getFullYear()).find((f) => f.chave === chave);
  return achado ? achado.nome : null;
}

/** A data é a quarta-feira de cinzas? Dispara o selo "banco abre só à tarde". */
function ehQuartaDeCinzas(data) {
  const chave = chaveData(data);
  return feriadosDoAno(data.getFullYear()).some((f) => f.meioExpediente && f.chave === chave);
}

module.exports = {
  chaveData,
  criarData,
  somarDias,
  domingoDePascoa,
  feriadosDoAno,
  diasNaoUteis,
  ehFeriado,
  ehFimDeSemana,
  ehQuartaDeCinzas,
  nomeDoFeriado,
};
