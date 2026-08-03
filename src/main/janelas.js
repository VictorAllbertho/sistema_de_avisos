'use strict';

const path = require('path');
const { BrowserWindow, Notification, screen } = require('electron');

/**
 * Janela principal + UMA janela de alerta agregada.
 *
 * A janela de alerta é única de propósito. Empilhar uma janela por aviso exigiria fila,
 * deslocamento em cascata e "a próxima aparece quando esta fechar" — e o resultado seria
 * irritante justamente na hora em que o usuário mais precisa entender o que apareceu.
 * Aqui, um aviso mostra o layout grandão e vários viram lista na MESMA janela.
 */

const PRELOAD = path.join(__dirname, 'preload.js');
const TELAS = path.join(__dirname, '..', 'renderer');

let principal = null;
let alerta = null;

/** Os avisos que estão na janela de alerta agora. */
let itensDoAlerta = [];

let encerrando = false;
const marcarEncerrando = () => { encerrando = true; };

// ---------------------------------------------------------------------------
// Janela principal
// ---------------------------------------------------------------------------

function criarPrincipal({ iconePath, aoFecharParaBandeja } = {}) {
  if (principal && !principal.isDestroyed()) return principal;

  principal = new BrowserWindow({
    width: 1100,
    height: 750,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#0f1420',
    icon: iconePath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  principal.setMenuBarVisibility(false);
  principal.loadFile(path.join(TELAS, 'index.html'));
  principal.once('ready-to-show', () => principal.show());

  // Fechar esconde na bandeja em vez de encerrar. Sem isso o usuário fecharia a janela
  // achando que minimizou e simplesmente pararia de receber avisos.
  principal.on('close', (evento) => {
    if (encerrando) return;
    evento.preventDefault();
    principal.hide();
    if (aoFecharParaBandeja) aoFecharParaBandeja();
  });

  return principal;
}

function mostrarPrincipal() {
  if (!principal || principal.isDestroyed()) return null;
  if (principal.isMinimized()) principal.restore();
  principal.show();
  principal.focus();
  return principal;
}

function principalVisivel() {
  return Boolean(principal && !principal.isDestroyed() && principal.isVisible());
}

/** Avisa a tela principal que os dados mudaram (ex.: aviso concluído pelo alerta). */
function recarregarPrincipal() {
  if (principal && !principal.isDestroyed()) principal.webContents.send('app:recarregar');
}

function enviarEstadoAtualizacao(estado) {
  if (principal && !principal.isDestroyed()) {
    principal.webContents.send('atualizacao:estado', estado);
  }
}

// ---------------------------------------------------------------------------
// Janela de alerta (única, agregada)
// ---------------------------------------------------------------------------

/**
 * A janela cresce conforme a lista, e só até onde a lista precisa — uma janela grande
 * com metade vazia parece defeito.
 *
 * A conta: 130 px de cabeçalho e rodapé + 72 px por linha. Acima de 7 avisos ela para
 * de crescer e o miolo passa a rolar.
 */
function alturaPara(quantidade) {
  if (quantidade <= 1) return 560;
  return Math.min(680, 130 + quantidade * 72);
}

function criarAlerta(iconePath) {
  const area = screen.getPrimaryDisplay().workAreaSize;
  const largura = Math.min(780, area.width - 40);

  alerta = new BrowserWindow({
    width: largura,
    height: alturaPara(1),
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    center: true,
    backgroundColor: '#0f1420',
    icon: iconePath,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 'screen-saver' põe a janela acima até de aplicativos em tela cheia.
  alerta.setAlwaysOnTop(true, 'screen-saver');
  alerta.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  alerta.loadFile(path.join(TELAS, 'alerta.html'));

  alerta.on('closed', () => {
    alerta = null;
    itensDoAlerta = [];
  });

  return alerta;
}

function enviarItens() {
  if (!alerta || alerta.isDestroyed()) return;

  const [largura] = alerta.getSize();
  alerta.setSize(largura, alturaPara(itensDoAlerta.length));
  alerta.center();
  alerta.webContents.send('alerta:itens', itensDoAlerta);
}

/**
 * Acrescenta avisos à janela de alerta, criando-a se preciso.
 * Um aviso que vence com a janela já aberta entra na lista — nunca abre outra janela.
 */
function mostrarAlertas(novos) {
  if (!novos || novos.length === 0) return;

  const chavesExistentes = new Set(itensDoAlerta.map((i) => `${i.avisoId}:${i.chave}`));
  for (const item of novos) {
    const chave = `${item.avisoId}:${item.chave}`;
    if (!chavesExistentes.has(chave)) {
      itensDoAlerta.push(item);
      chavesExistentes.add(chave);
    }
  }

  const nova = !alerta || alerta.isDestroyed();
  if (nova) criarAlerta();

  const revelar = () => {
    enviarItens();
    alerta.show();
    alerta.focus();
    alerta.moveTop();
  };

  if (nova) alerta.once('ready-to-show', revelar);
  else revelar();
}

/** Remove um aviso da janela. Quando esvazia, a janela fecha sozinha. */
function removerDoAlerta(avisoId, chave) {
  itensDoAlerta = itensDoAlerta.filter((i) => !(i.avisoId === avisoId && i.chave === chave));
  if (itensDoAlerta.length === 0) fecharAlerta();
  else enviarItens();
}

function fecharAlerta() {
  if (alerta && !alerta.isDestroyed()) alerta.close();
  alerta = null;
  itensDoAlerta = [];
}

const temAlertaAberto = () => Boolean(alerta && !alerta.isDestroyed());

// ---------------------------------------------------------------------------

/**
 * Notificação nativa, disparada junto com a janela. Fica na Central de Ações mesmo com
 * o PC bloqueado e traz o som padrão do Windows — o único retorno sonoro desta versão.
 */
function notificar(titulo, corpo) {
  if (!Notification.isSupported()) return;
  new Notification({ title: titulo, body: corpo, silent: false }).show();
}

module.exports = {
  criarPrincipal,
  mostrarPrincipal,
  principalVisivel,
  recarregarPrincipal,
  enviarEstadoAtualizacao,
  mostrarAlertas,
  removerDoAlerta,
  fecharAlerta,
  temAlertaAberto,
  notificar,
  marcarEncerrando,
};
