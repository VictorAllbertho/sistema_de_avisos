'use strict';

const armazenamento = require('./armazenamento');
const { ocorrenciasNoIntervalo, proximasOcorrencias } = require('./recorrencia');

/**
 * Agendador por VARREDURA PERIÓDICA, não por setTimeout de longo prazo.
 *
 * O Windows suspende timers quando o PC dorme, e eles voltam a disparar de forma
 * imprevisível ao acordar — bibliotecas de agendamento in-process (node-schedule e
 * parentes) sofrem exatamente disso. Uma varredura barata a cada 30 segundos, que
 * pergunta "o que venceu desde a última vez?", é imune a suspensão, a mudança de
 * relógio e a horário de verão.
 */

const INTERVALO_MS = 30_000;

/** Delta entre dois ticks acima disto significa que o PC dormiu ou o relógio mudou. */
const SALTO_SUSPEITO_MS = 5 * 60_000;

let temporizador = null;
let aoDisparar = () => {};

/**
 * Flag de reentrância. Se uma varredura demorar mais que o intervalo — e a recuperação
 * de avisos perdidos é justamente a mais pesada — a seguinte é descartada em vez de
 * rodar por cima, que é onde apareceria disparo duplicado.
 */
let rodando = false;

// ---------------------------------------------------------------------------

const chaveDe = (avisoId, chaveOcorrencia) => `${avisoId}:${chaveOcorrencia}`;

/** O usuário pausou os avisos pelo menu da bandeja e a pausa ainda vale? */
function estaPausado(agora) {
  const ate = armazenamento.estado().pausadoAte;
  return Boolean(ate) && new Date(ate) > agora;
}

/** Sonecas cujo horário já chegou. */
function coletarSonecas(agora) {
  const pendentes = [];
  const soneca = armazenamento.estado().soneca;

  for (const [chave, quando] of Object.entries(soneca)) {
    if (new Date(quando) > agora) continue;

    const separador = chave.indexOf(':');
    const avisoId = chave.slice(0, separador);
    const chaveOcorrencia = chave.slice(separador + 1);
    const aviso = armazenamento.acharAviso(avisoId);

    delete soneca[chave];
    if (!aviso || aviso.ativo === false) continue;
    if ((aviso.concluidos || []).includes(chaveOcorrencia)) continue;

    pendentes.push({ aviso, chaveOcorrencia, adiado: true });
  }
  return pendentes;
}

/** Ocorrências que venceram entre a última verificação e agora. */
function coletarVencidas(agora) {
  const config = armazenamento.config();
  const estado = armazenamento.estado();
  const opcoes = armazenamento.opcoesFeriado();

  const ultima = estado.ultimaVerificacao ? new Date(estado.ultimaVerificacao) : agora;

  // A tolerância evita que um PC desligado por duas semanas despeje 40 avisos na tela.
  const tolerancia = (config.toleranciaAvisosPerdidosDias ?? 3) * 86400000;
  const inicio = new Date(Math.max(ultima.getTime(), agora.getTime() - tolerancia));

  const pendentes = [];
  for (const aviso of armazenamento.avisos()) {
    if (aviso.ativo === false) continue;

    for (const oc of ocorrenciasNoIntervalo(aviso, inicio, agora, opcoes)) {
      const chave = chaveDe(aviso.id, oc.chaveEfetiva);
      if (estado.disparados[chave]) continue;
      if (estado.soneca[chave]) continue; // já foi adiado; espera a soneca
      if ((aviso.concluidos || []).includes(oc.chaveEfetiva)) continue;

      armazenamento.marcarDisparado(aviso.id, oc.chaveEfetiva, agora);
      pendentes.push({ aviso, chaveOcorrencia: oc.chaveEfetiva, ocorrencia: oc, adiado: false });
    }
  }
  return pendentes;
}

/**
 * Uma varredura. `motivo` só serve para o log: 'tick', 'inicio', 'resume', 'manual'.
 */
function verificar(motivo = 'tick') {
  if (rodando) return;
  rodando = true;

  try {
    const agora = new Date();

    if (estaPausado(agora)) {
      armazenamento.registrarVerificacao(agora);
      return;
    }

    const pendentes = [...coletarSonecas(agora), ...coletarVencidas(agora)];
    armazenamento.registrarVerificacao(agora);

    if (pendentes.length > 0) {
      console.log(`[agendador] ${pendentes.length} aviso(s) para mostrar (${motivo})`);
      aoDisparar(pendentes);
    }
  } catch (e) {
    // Uma varredura que estoura não pode derrubar as seguintes: o app inteiro existe
    // para avisar, e parar de varrer seria o pior defeito possível.
    console.error('[agendador] falha na varredura:', e);
  } finally {
    rodando = false;
  }
}

// ---------------------------------------------------------------------------

let ultimoTick = Date.now();

function iniciar(opcoes = {}) {
  aoDisparar = opcoes.aoDisparar || (() => {});

  // A primeira varredura recupera o que venceu com o app fechado.
  verificar('inicio');

  ultimoTick = Date.now();
  temporizador = setInterval(() => {
    const agora = Date.now();
    const delta = agora - ultimoTick;
    ultimoTick = agora;
    verificar(delta > SALTO_SUSPEITO_MS ? 'salto-de-relogio' : 'tick');
  }, INTERVALO_MS);

  // O Electron não está disponível nos testes; por isso o require preguiçoso.
  try {
    const { powerMonitor } = require('electron');
    powerMonitor.on('resume', () => {
      ultimoTick = Date.now();
      verificar('resume');
    });
  } catch {
    /* fora do Electron */
  }
}

function parar() {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}

/** Pausa os disparos por N minutos (menu da bandeja). */
function pausarPor(minutos) {
  const ate = new Date(Date.now() + minutos * 60000);
  armazenamento.estado().pausadoAte = ate.toISOString();
  armazenamento.salvar();
  return ate;
}

function retomar() {
  armazenamento.estado().pausadoAte = null;
  armazenamento.salvar();
}

const pausadoAte = () => {
  const ate = armazenamento.estado().pausadoAte;
  return ate && new Date(ate) > new Date() ? new Date(ate) : null;
};

/**
 * O próximo aviso de todos, para a dica da bandeja e para a trava do reinício
 * por atualização.
 */
function proximoDeTodos(apartirDe = new Date()) {
  const opcoes = armazenamento.opcoesFeriado();
  let melhor = null;

  for (const aviso of armazenamento.avisos()) {
    if (aviso.ativo === false) continue;
    const [oc] = proximasOcorrencias(aviso, apartirDe, 1, opcoes);
    if (oc && (!melhor || oc.instante < melhor.ocorrencia.instante)) {
      melhor = { aviso, ocorrencia: oc };
    }
  }

  for (const [chave, quando] of Object.entries(armazenamento.estado().soneca)) {
    const instante = new Date(quando);
    if (instante < apartirDe) continue;
    if (melhor && instante >= melhor.ocorrencia.instante) continue;
    const aviso = armazenamento.acharAviso(chave.slice(0, chave.indexOf(':')));
    if (aviso) melhor = { aviso, ocorrencia: { instante, adiado: true } };
  }

  return melhor;
}

/** Existe algum aviso prestes a tocar? Usado para segurar o reinício da atualização. */
function temAvisoIminente(minutos = 5) {
  const proximo = proximoDeTodos();
  if (!proximo) return false;
  return proximo.ocorrencia.instante.getTime() - Date.now() <= minutos * 60000;
}

module.exports = {
  INTERVALO_MS,
  iniciar,
  parar,
  verificar,
  pausarPor,
  retomar,
  pausadoAte,
  proximoDeTodos,
  temAvisoIminente,
};
