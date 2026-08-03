'use strict';

const path = require('path');
const { app, ipcMain, Tray, Menu, shell, nativeImage } = require('electron');

const armazenamento = require('./armazenamento');
const agendador = require('./agendador');
const atualizador = require('./atualizador');
const janelas = require('./janelas');
const {
  proximasOcorrencias,
  ocorrenciasNoIntervalo,
  descrever,
  descreverAjuste,
  validarRRule,
} = require('./recorrencia');
const { feriadosDoAno, chaveData, criarData } = require('./feriados');

const ICONE = path.join(__dirname, '..', '..', 'build', 'icon.ico');

let bandeja = null;

/**
 * Sem o AppUserModelID o Windows simplesmente não exibe as notificações nativas.
 * Em desenvolvimento ele precisa apontar para o executável do Electron.
 */
app.setAppUserModelId(app.isPackaged ? 'com.vallbertho.sistemadeavisos' : process.execPath);

// Instância única: uma segunda execução só traz a janela existente para a frente.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => janelas.mostrarPrincipal());
  iniciar();
}

// ---------------------------------------------------------------------------

function iniciar() {
  app.whenReady().then(() => {
    armazenamento.inicializar(app.getPath('userData'));
    aplicarInicioAutomatico();

    const abrirEscondido = process.argv.includes('--hidden');
    janelas.criarPrincipal({
      iconePath: ICONE,
      aoFecharParaBandeja: avisarSobreBandeja,
    });
    if (abrirEscondido) {
      // A janela é criada mas nunca revelada: o app sobe direto para a bandeja.
      const janela = require('electron').BrowserWindow.getAllWindows()[0];
      if (janela) janela.once('ready-to-show', () => janela.hide());
    }

    criarBandeja();
    registrarIPC();

    agendador.iniciar({ aoDisparar: dispararAvisos });

    atualizador.iniciar({
      alertaAberto: janelas.temAlertaAberto,
      aoMudarEstado: (estado) => {
        janelas.enviarEstadoAtualizacao(estado);
        atualizarMenuBandeja();
      },
    });

    setInterval(atualizarMenuBandeja, 60_000);
  });

  app.on('window-all-closed', () => {
    // Não encerra: o app vive na bandeja, senão pararia de avisar.
  });

  app.on('before-quit', () => {
    janelas.marcarEncerrando();
    agendador.parar();
    atualizador.parar();
  });
}

// ---------------------------------------------------------------------------
// Disparo dos avisos
// ---------------------------------------------------------------------------

function dispararAvisos(pendentes) {
  const itens = pendentes.map(({ aviso, chaveOcorrencia, ocorrencia, adiado }) => ({
    avisoId: aviso.id,
    chave: chaveOcorrencia,
    titulo: aviso.titulo,
    descricao: aviso.descricao || '',
    categoria: aviso.categoria || '',
    cor: aviso.cor || '#3b82f6',
    emoji: aviso.emoji || '🔔',
    quando: (ocorrencia ? ocorrencia.instante : new Date()).toISOString(),
    adiado: Boolean(adiado),
    legenda: ocorrencia ? descreverAjuste(ocorrencia) : null,
  }));

  janelas.mostrarAlertas(itens);

  if (itens.length === 1) janelas.notificar(itens[0].titulo, itens[0].descricao || 'Aviso agendado');
  else janelas.notificar(`${itens.length} avisos`, itens.map((i) => i.titulo).join(' · '));

  atualizarMenuBandeja();
}

// ---------------------------------------------------------------------------
// Bandeja
// ---------------------------------------------------------------------------

function textoDoProximo() {
  const pausa = agendador.pausadoAte();
  if (pausa) {
    return `Pausado até ${pausa.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  const proximo = agendador.proximoDeTodos();
  if (!proximo) return 'Nenhum aviso agendado';

  const quando = proximo.ocorrencia.instante;
  const data = quando.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const hora = quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${proximo.aviso.titulo} — ${data} às ${hora}`;
}

function criarBandeja() {
  let imagem = nativeImage.createFromPath(ICONE);
  if (imagem.isEmpty()) imagem = nativeImage.createEmpty();

  bandeja = new Tray(imagem);
  bandeja.on('double-click', () => janelas.mostrarPrincipal());
  atualizarMenuBandeja();
}

function atualizarMenuBandeja() {
  if (!bandeja) return;

  const estadoAtualizacao = atualizador.estado();
  const pausa = agendador.pausadoAte();

  const itens = [
    { label: 'Abrir Sistema de Avisos', click: () => janelas.mostrarPrincipal() },
    { type: 'separator' },
    { label: `Próximo: ${textoDoProximo()}`, enabled: false },
    { type: 'separator' },
  ];

  if (pausa) {
    itens.push({ label: 'Retomar avisos', click: () => { agendador.retomar(); atualizarMenuBandeja(); } });
  } else {
    itens.push({
      label: 'Pausar avisos por 1 hora',
      click: () => { agendador.pausarPor(60); atualizarMenuBandeja(); },
    });
  }

  if (estadoAtualizacao.versaoPronta) {
    itens.push({ type: 'separator' });
    itens.push({
      label: `Reiniciar e atualizar (${estadoAtualizacao.versaoPronta})`,
      click: () => {
        const r = atualizador.reiniciarEInstalar();
        if (!r.pode) janelas.notificar('Atualização adiada', r.motivo);
      },
    });
  }

  itens.push({ type: 'separator' });
  itens.push({ label: 'Sair', click: () => app.quit() });

  bandeja.setToolTip(`Sistema de Avisos\n${textoDoProximo()}`);
  bandeja.setContextMenu(Menu.buildFromTemplate(itens));
}

function avisarSobreBandeja() {
  if (armazenamento.config().avisouSobreBandeja) return;
  armazenamento.salvarConfig({ avisouSobreBandeja: true });
  janelas.notificar(
    'Sistema de Avisos continua rodando',
    'O app ficou na bandeja, ao lado do relógio, e segue avisando. Para encerrar de vez, clique com o botão direito no ícone e escolha Sair.'
  );
}

function aplicarInicioAutomatico() {
  if (!app.isPackaged) return; // em desenvolvimento não mexe no registro do Windows
  const ligado = armazenamento.config().iniciarComWindows !== false;
  app.setLoginItemSettings({ openAtLogin: ligado, args: ['--hidden'] });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

/** Enriquece um aviso com a próxima ocorrência e a frase legível da regra. */
function decorar(aviso) {
  const opcoes = armazenamento.opcoesFeriado();
  const [proxima] = proximasOcorrencias(aviso, new Date(), 1, opcoes);
  return {
    ...aviso,
    descricaoRegra: descrever(aviso),
    proxima: proxima
      ? { ...proxima, instante: proxima.instante.toISOString(), legenda: descreverAjuste(proxima) }
      : null,
  };
}

function serializar(ocorrencia, aviso) {
  return {
    avisoId: aviso.id,
    titulo: aviso.titulo,
    descricao: aviso.descricao || '',
    categoria: aviso.categoria || '',
    cor: aviso.cor || '#3b82f6',
    emoji: aviso.emoji || '🔔',
    chave: ocorrencia.chaveEfetiva,
    chaveTeorica: ocorrencia.chaveTeorica,
    instante: ocorrencia.instante.toISOString(),
    ajustado: ocorrencia.ajustado,
    legenda: descreverAjuste(ocorrencia),
    concluida: (aviso.concluidos || []).includes(ocorrencia.chaveEfetiva),
  };
}

function registrarIPC() {
  ipcMain.handle('app:versao', () => app.getVersion());

  // --- avisos -------------------------------------------------------------
  ipcMain.handle('avisos:listar', () => armazenamento.avisos().map(decorar));

  ipcMain.handle('avisos:salvar', (_e, aviso) => {
    const salvo = armazenamento.salvarAviso(aviso);
    atualizarMenuBandeja();
    return decorar(salvo);
  });

  ipcMain.handle('avisos:excluir', (_e, id) => {
    const r = armazenamento.excluirAviso(id);
    atualizarMenuBandeja();
    return r;
  });

  ipcMain.handle('avisos:duplicar', (_e, id) => {
    const original = armazenamento.acharAviso(id);
    if (!original) return null;
    const { id: _ignorar, criadoEm, atualizadoEm, ...resto } = original;
    return decorar(armazenamento.salvarAviso({
      ...resto,
      titulo: `${original.titulo} (cópia)`,
      concluidos: [],
    }));
  });

  ipcMain.handle('avisos:alternarAtivo', (_e, { id, ativo }) => {
    const av = armazenamento.acharAviso(id);
    if (!av) return null;
    av.ativo = ativo;
    armazenamento.salvar();
    atualizarMenuBandeja();
    return decorar(av);
  });

  // --- consultas de data --------------------------------------------------
  ipcMain.handle('agenda:proximos', (_e, dias = 60) => {
    const opcoes = armazenamento.opcoesFeriado();
    const de = new Date();
    const ate = new Date(de.getTime() + dias * 86400000);
    const lista = [];
    for (const aviso of armazenamento.avisos()) {
      if (aviso.ativo === false) continue;
      for (const oc of ocorrenciasNoIntervalo(aviso, de, ate, opcoes)) {
        lista.push(serializar(oc, aviso));
      }
    }
    lista.sort((a, b) => new Date(a.instante) - new Date(b.instante));
    return lista;
  });

  ipcMain.handle('agenda:mes', (_e, { ano, mes }) => {
    const opcoes = armazenamento.opcoesFeriado();
    const de = criarData(ano, mes, 1);
    const ate = new Date(ano, mes, 0, 23, 59, 59); // dia 0 do mês seguinte = último deste
    const lista = [];
    for (const aviso of armazenamento.avisos()) {
      if (aviso.ativo === false) continue;
      for (const oc of ocorrenciasNoIntervalo(aviso, de, ate, opcoes)) {
        lista.push(serializar(oc, aviso));
      }
    }
    lista.sort((a, b) => new Date(a.instante) - new Date(b.instante));
    return lista;
  });

  // A pré-visualização é o que impede o usuário descobrir só daqui a um mês que a
  // regra ficou diferente do que ele queria.
  ipcMain.handle('agenda:previsao', (_e, rascunho) => {
    try {
      const opcoes = armazenamento.opcoesFeriado();
      const proximas = proximasOcorrencias({ ...rascunho, ativo: true }, new Date(), 5, opcoes);
      return {
        ok: true,
        descricao: descrever(rascunho),
        datas: proximas.map((o) => ({
          chaveEfetiva: o.chaveEfetiva,
          chaveTeorica: o.chaveTeorica,
          instante: o.instante.toISOString(),
          ajustado: o.ajustado,
          legenda: descreverAjuste(o),
        })),
      };
    } catch (e) {
      return { ok: false, erro: e.message };
    }
  });

  ipcMain.handle('agenda:validarRRule', (_e, texto) => validarRRule(texto));

  ipcMain.handle('agenda:feriados', (_e, { ano, calendario }) =>
    feriadosDoAno(ano)
      .filter((f) => !(f.somenteBancario && calendario !== 'bancario'))
      .map((f) => ({ chave: f.chave, nome: f.nome, meioExpediente: Boolean(f.meioExpediente) }))
  );

  // --- configuração -------------------------------------------------------
  ipcMain.handle('config:obter', () => ({
    ...armazenamento.config(),
    versao: app.getVersion(),
    caminhoDados: armazenamento.caminhoArquivo(),
  }));

  ipcMain.handle('config:salvar', (_e, parcial) => {
    const config = armazenamento.salvarConfig(parcial);
    if ('iniciarComWindows' in parcial) aplicarInicioAutomatico();
    atualizarMenuBandeja();
    return config;
  });

  ipcMain.handle('config:abrirPasta', () => {
    shell.showItemInFolder(armazenamento.caminhoArquivo());
  });

  // --- alerta -------------------------------------------------------------
  ipcMain.handle('alerta:concluir', (_e, { avisoId, chave }) => {
    armazenamento.concluirOcorrencia(avisoId, chave);
    janelas.removerDoAlerta(avisoId, chave);
    janelas.recarregarPrincipal();
    atualizarMenuBandeja();
  });

  ipcMain.handle('alerta:adiar', (_e, { avisoId, chave, minutos }) => {
    const quando = armazenamento.adiarOcorrencia(avisoId, chave, minutos);
    janelas.removerDoAlerta(avisoId, chave);
    atualizarMenuBandeja();
    return quando.toISOString();
  });

  ipcMain.handle('alerta:dispensar', (_e, { avisoId, chave }) => {
    janelas.removerDoAlerta(avisoId, chave);
  });

  ipcMain.handle('alerta:fechar', () => janelas.fecharAlerta());

  // --- atualização --------------------------------------------------------
  ipcMain.handle('atualizacao:estado', () => atualizador.estado());
  ipcMain.handle('atualizacao:reiniciar', () => atualizador.reiniciarEInstalar());
}
