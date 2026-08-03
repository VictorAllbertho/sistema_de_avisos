'use strict';

const { app } = require('electron');
const agendador = require('./agendador');
const armazenamento = require('./armazenamento');

/**
 * Auto-update via GitHub Releases.
 *
 * É a ÚNICA chamada de rede do programa inteiro: um GET perguntando "qual a última
 * versão?". Não envia dado nenhum, nem identificador. Os avisos do usuário nunca saem
 * do %APPDATA%.
 */

const ATRASO_INICIAL_MS = 30_000; // não competir com o boot do Windows
const INTERVALO_CHECAGEM_MS = 6 * 60 * 60 * 1000; // o app fica dias na bandeja

let autoUpdater = null;
let versaoPronta = null;
let aoMudarEstado = () => {};
let temporizador = null;

/** Há uma janela de alerta na tela? Injetado pelo main para evitar dependência circular. */
let alertaAberto = () => false;

// ---------------------------------------------------------------------------

/**
 * Pode reiniciar agora para instalar?
 *
 * A função do programa é avisar. Perder um aviso porque o app escolheu se reiniciar
 * naquele exato segundo seria o pior defeito possível — então o reinício cede a vez.
 */
function podeReiniciar() {
  if (!versaoPronta) return { pode: false, motivo: 'Nenhuma atualização baixada.' };
  if (alertaAberto()) {
    return { pode: false, motivo: 'Há um aviso na tela. Conclua ou adie antes de reiniciar.' };
  }
  if (agendador.temAvisoIminente(5)) {
    return { pode: false, motivo: 'Um aviso vai tocar nos próximos 5 minutos.' };
  }
  return { pode: true };
}

function reiniciarEInstalar() {
  const veredito = podeReiniciar();
  if (!veredito.pode) return veredito;
  // isSilent = true, isForceRunAfter = true → reinstala e reabre sozinho
  autoUpdater.quitAndInstall(true, true);
  return { pode: true };
}

function estado() {
  return {
    versaoAtual: app.getVersion(),
    versaoPronta,
    ativo: Boolean(autoUpdater),
  };
}

function checarAgora() {
  if (!autoUpdater) return;
  autoUpdater.checkForUpdates().catch(silenciar);
}

/** Falha de rede não vira caixa de erro: o app precisa funcionar inteiro sem internet. */
function silenciar(erro) {
  console.log('[atualizador] checagem falhou (ignorado):', erro?.message || erro);
}

// ---------------------------------------------------------------------------

function iniciar(opcoes = {}) {
  aoMudarEstado = opcoes.aoMudarEstado || (() => {});
  alertaAberto = opcoes.alertaAberto || (() => false);

  // O electron-updater estoura em desenvolvimento, onde não há app instalado para
  // substituir. Nem registramos a checagem nesse caso.
  if (!app.isPackaged) {
    console.log('[atualizador] desativado em desenvolvimento');
    return;
  }
  if (armazenamento.config().atualizacaoAutomatica === false) {
    console.log('[atualizador] desativado pela configuração do usuário');
    return;
  }

  autoUpdater = require('electron-updater').autoUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // rede de segurança se o usuário nunca clicar
  autoUpdater.logger = null;

  autoUpdater.on('update-available', (info) => {
    console.log('[atualizador] versão disponível:', info.version);
  });

  autoUpdater.on('update-downloaded', (info) => {
    versaoPronta = info.version;
    console.log('[atualizador] pronta para instalar:', info.version);
    aoMudarEstado(estado());
  });

  autoUpdater.on('error', silenciar);

  setTimeout(checarAgora, ATRASO_INICIAL_MS);
  temporizador = setInterval(checarAgora, INTERVALO_CHECAGEM_MS);
}

function parar() {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}

module.exports = { iniciar, parar, checarAgora, estado, podeReiniciar, reiniciarEInstalar };
