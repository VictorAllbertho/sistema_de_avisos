'use strict';

/* Janela de alerta agregada.
   1 aviso  → layout grandão, para ser lido de longe.
   2 ou mais → lista na MESMA janela, com Concluído e Adiar em cada linha.
   Um aviso que vence com a janela já aberta entra na lista; nunca abre outra janela. */

const $ = (id) => document.getElementById(id);

const OPCOES_SONECA = [
  { rotulo: 'Adiar 5 minutos', minutos: 5 },
  { rotulo: 'Adiar 15 minutos', minutos: 15 },
  { rotulo: 'Adiar 30 minutos', minutos: 30 },
  { rotulo: 'Adiar 1 hora', minutos: 60 },
  { rotulo: 'Adiar 4 horas', minutos: 240 },
  { rotulo: 'Adiar para amanhã', minutos: 24 * 60 },
];

let itens = [];

function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function quandoLegivel(iso) {
  const data = new Date(iso);
  const hoje = new Date();
  const mesmoDia = data.toDateString() === hoje.toDateString();
  const hora = data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (mesmoDia) return `hoje às ${hora}`;

  const nome = data.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
  return `${nome} às ${hora}`;
}

// ---------------------------------------------------------------- desenho

function desenhar() {
  if (itens.length === 0) return;

  $('faixa').style.setProperty('--cor-aviso', itens[0].cor);
  document.documentElement.style.setProperty('--cor-aviso', itens[0].cor);

  if (itens.length === 1) desenharUnico(itens[0]);
  else desenharLista();
}

function desenharUnico(item) {
  $('rotuloTopo').textContent = item.adiado ? 'Aviso adiado' : 'Aviso';

  $('miolo').innerHTML = `
    <div class="unico">
      <div class="emoji">${esc(item.emoji)}</div>
      ${item.adiado ? '<div class="selo-adiado">⏰ Você adiou este aviso</div>' : ''}
      ${item.categoria ? `<div class="etiqueta">${esc(item.categoria)}</div>` : ''}
      <div class="titulo">${esc(item.titulo)}</div>
      <div class="quando">${esc(quandoLegivel(item.quando))}</div>
      ${item.descricao ? `<div class="descricao">${esc(item.descricao)}</div>` : ''}
    </div>`;

  $('rodape').innerHTML = `
    <span class="contagem"></span>
    ${menuAdiarHTML(item, '')}
    <button class="botao concluir" data-concluir="${esc(item.chave)}" data-aviso="${esc(item.avisoId)}">
      Concluído
    </button>`;

  ligarEventos();
}

function desenharLista() {
  $('rotuloTopo').textContent = `${itens.length} avisos`;

  $('miolo').innerHTML = `<div class="lista">${itens.map((item) => `
    <div class="linha" style="--cor-linha:${esc(item.cor)}">
      <span class="emoji">${esc(item.emoji)}</span>
      <div class="info">
        <div class="nome">${esc(item.titulo)}</div>
        <div class="sub">
          ${esc(quandoLegivel(item.quando))}${item.descricao ? ` · ${esc(item.descricao)}` : ''}
        </div>
      </div>
      <div class="acoes">
        ${menuAdiarHTML(item, 'pequeno')}
        <button class="botao concluir pequeno" data-concluir="${esc(item.chave)}" data-aviso="${esc(item.avisoId)}">
          Concluído
        </button>
      </div>
    </div>`).join('')}</div>`;

  $('rodape').innerHTML = `
    <span class="contagem">${itens.length} avisos aguardando</span>
    <button class="botao" id="btnConcluirTodos">Concluir todos</button>`;

  ligarEventos();
}

function menuAdiarHTML(item, classe) {
  const id = `${item.avisoId}|${item.chave}`;
  return `
    <div class="envelope-adiar">
      <button class="botao ${classe}" data-abrir-adiar="${esc(id)}">Adiar ▾</button>
      <div class="menu-adiar" data-menu="${esc(id)}">
        ${OPCOES_SONECA.map((o) => `
          <button data-adiar="${esc(id)}" data-minutos="${o.minutos}">${o.rotulo}</button>`).join('')}
      </div>
    </div>`;
}

// ---------------------------------------------------------------- eventos

function fecharMenus() {
  document.querySelectorAll('.menu-adiar').forEach((m) => m.classList.remove('aberto'));
}

function ligarEventos() {
  document.querySelectorAll('[data-abrir-adiar]').forEach((botao) => {
    botao.addEventListener('click', (e) => {
      e.stopPropagation();
      const alvo = document.querySelector(`[data-menu="${CSS.escape(botao.dataset.abrirAdiar)}"]`);
      const jaAberto = alvo.classList.contains('aberto');
      fecharMenus();
      if (!jaAberto) alvo.classList.add('aberto');
    });
  });

  document.querySelectorAll('[data-adiar]').forEach((botao) => {
    botao.addEventListener('click', async (e) => {
      e.stopPropagation();
      const [avisoId, chave] = botao.dataset.adiar.split('|');
      fecharMenus();
      await window.api.adiar(avisoId, chave, Number(botao.dataset.minutos));
    });
  });

  document.querySelectorAll('[data-concluir]').forEach((botao) => {
    botao.addEventListener('click', async () => {
      await window.api.concluir(botao.dataset.aviso, botao.dataset.concluir);
    });
  });

  const todos = $('btnConcluirTodos');
  if (todos) {
    todos.addEventListener('click', async () => {
      // Cópia da lista: cada conclusão faz o processo principal reenviar os itens.
      for (const item of [...itens]) await window.api.concluir(item.avisoId, item.chave);
    });
  }
}

document.addEventListener('click', fecharMenus);

// Fechar só dispensa da tela — não marca como concluído, e o aviso continua no histórico.
$('btnFechar').addEventListener('click', () => window.api.fecharAlerta());

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.api.fecharAlerta();
  // Enter conclui, mas só no modo de um aviso: numa lista seria ambíguo qual deles.
  if (e.key === 'Enter' && itens.length === 1) {
    window.api.concluir(itens[0].avisoId, itens[0].chave);
  }
});

window.api.onAlertas((novos) => {
  itens = novos || [];
  desenhar();
});
