'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Única ponte entre as telas e o processo principal.
 *
 * As telas rodam com contextIsolation, sandbox e sem acesso ao Node. Tudo que elas
 * podem fazer está listado aqui — nada além disso.
 */
contextBridge.exposeInMainWorld('api', {
  // --- avisos -------------------------------------------------------------
  listarAvisos: () => ipcRenderer.invoke('avisos:listar'),
  salvarAviso: (aviso) => ipcRenderer.invoke('avisos:salvar', aviso),
  excluirAviso: (id) => ipcRenderer.invoke('avisos:excluir', id),
  duplicarAviso: (id) => ipcRenderer.invoke('avisos:duplicar', id),
  alternarAtivo: (id, ativo) => ipcRenderer.invoke('avisos:alternarAtivo', { id, ativo }),

  // --- consultas de data --------------------------------------------------
  agenda: (dias) => ipcRenderer.invoke('agenda:proximos', dias),
  calendario: (ano, mes) => ipcRenderer.invoke('agenda:mes', { ano, mes }),
  /** Pré-visualização em tempo real das próximas datas enquanto o usuário digita. */
  previsao: (rascunho) => ipcRenderer.invoke('agenda:previsao', rascunho),
  validarRRule: (texto) => ipcRenderer.invoke('agenda:validarRRule', texto),
  feriados: (ano, calendario) => ipcRenderer.invoke('agenda:feriados', { ano, calendario }),

  // --- configuração -------------------------------------------------------
  obterConfig: () => ipcRenderer.invoke('config:obter'),
  salvarConfig: (parcial) => ipcRenderer.invoke('config:salvar', parcial),
  abrirPastaDados: () => ipcRenderer.invoke('config:abrirPasta'),

  // --- alerta -------------------------------------------------------------
  concluir: (avisoId, chave) => ipcRenderer.invoke('alerta:concluir', { avisoId, chave }),
  adiar: (avisoId, chave, minutos) => ipcRenderer.invoke('alerta:adiar', { avisoId, chave, minutos }),
  dispensarAlerta: (avisoId, chave) => ipcRenderer.invoke('alerta:dispensar', { avisoId, chave }),
  fecharAlerta: () => ipcRenderer.invoke('alerta:fechar'),
  onAlertas: (callback) => {
    ipcRenderer.on('alerta:itens', (_evento, itens) => callback(itens));
  },

  // --- atualização --------------------------------------------------------
  estadoAtualizacao: () => ipcRenderer.invoke('atualizacao:estado'),
  reiniciarEAtualizar: () => ipcRenderer.invoke('atualizacao:reiniciar'),
  onAtualizacao: (callback) => {
    ipcRenderer.on('atualizacao:estado', (_evento, estado) => callback(estado));
  },

  // --- avisos gerais da janela principal ----------------------------------
  onRecarregar: (callback) => {
    ipcRenderer.on('app:recarregar', () => callback());
  },
  versao: () => ipcRenderer.invoke('app:versao'),
});
