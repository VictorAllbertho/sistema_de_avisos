'use strict';

/* Janela principal. Sem framework: são quatro telas simples e HTML/JS direto mantém o
   projeto legível e o instalador pequeno. */

const $ = (id) => document.getElementById(id);

const CORES = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#64748b'];
const EMOJIS = ['🔔', '💰', '💊', '🎂', '📅', '💼', '🏠', '🚗', '📞', '✈️', '🐶', '⚽'];
const SIGLAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

let avisos = [];
let config = {};
let editando = null;
let mesVisivel = new Date();

// ---------------------------------------------------------------- utilidades

const pad = (n) => String(n).padStart(2, '0');
const chaveDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function formatarDia(chave) {
  const [ano, mes, dia] = chave.split('-').map(Number);
  const data = new Date(ano, mes - 1, dia);
  const nome = data.toLocaleDateString('pt-BR', { weekday: 'long' });
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}, ${pad(dia)}/${pad(mes)}/${ano}`;
}

function diasAte(chave) {
  const [ano, mes, dia] = chave.split('-').map(Number);
  const alvo = new Date(ano, mes - 1, dia);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  return Math.round((alvo - hoje) / 86400000);
}

function textoRelativo(chave) {
  const d = diasAte(chave);
  if (d === 0) return 'hoje';
  if (d === 1) return 'amanhã';
  if (d < 0) return `há ${Math.abs(d)} dia${Math.abs(d) > 1 ? 's' : ''}`;
  if (d < 7) return `em ${d} dias`;
  if (d < 30) return `em ${Math.round(d / 7)} semana${d >= 14 ? 's' : ''}`;
  return `em ${Math.round(d / 30)} ${Math.round(d / 30) === 1 ? 'mês' : 'meses'}`;
}

const horaDe = (iso) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Escapa texto vindo do usuário antes de injetar em innerHTML. */
function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// -------------------------------------------------------------------- abas

document.querySelectorAll('.aba').forEach((aba) => {
  aba.addEventListener('click', () => {
    document.querySelectorAll('.aba').forEach((a) => a.classList.remove('ativa'));
    document.querySelectorAll('.painel').forEach((p) => p.classList.remove('ativo'));
    aba.classList.add('ativa');
    $(`painel-${aba.dataset.painel}`).classList.add('ativo');
    if (aba.dataset.painel === 'calendario') desenharCalendario();
  });
});

// ------------------------------------------------------------------ agenda

async function carregarAgenda() {
  const dias = Number($('janelaAgenda').value);
  const itens = await window.api.agenda(dias);
  const alvo = $('listaAgenda');

  if (itens.length === 0) {
    alvo.innerHTML = `
      <div class="vazio">
        <div class="icone">📭</div>
        <p>Nenhum aviso nos próximos ${dias} dias.</p>
        <button class="botao primario" onclick="document.querySelector('[data-painel=avisos]').click()">
          Criar meu primeiro aviso
        </button>
      </div>`;
    return;
  }

  const porDia = new Map();
  for (const item of itens) {
    if (!porDia.has(item.chave)) porDia.set(item.chave, []);
    porDia.get(item.chave).push(item);
  }

  alvo.innerHTML = [...porDia.entries()].map(([chave, doDia]) => `
    <div class="grupo-dia">
      <div class="cabecalho-dia">
        <span class="dia">${esc(formatarDia(chave))}</span>
        <span class="relativo">${esc(textoRelativo(chave))}</span>
      </div>
      ${doDia.map(linhaAgenda).join('')}
    </div>`).join('');
}

function linhaAgenda(item) {
  const legenda = item.ajustado ? `
    <div class="ajuste">
      <span class="riscado">${esc(formatarDia(item.chaveTeorica).split(',')[1].trim())}</span>
      <span>→</span>
      <span>${esc(item.legenda || '')}</span>
    </div>` : '';

  return `
    <div class="item" style="border-left-color:${esc(item.cor)}">
      <span class="emoji">${esc(item.emoji)}</span>
      <div class="corpo">
        <div class="titulo">
          ${esc(item.titulo)}
          ${item.categoria ? `<span class="etiqueta">${esc(item.categoria)}</span>` : ''}
        </div>
        ${item.descricao ? `<div class="desc">${esc(item.descricao)}</div>` : ''}
        ${legenda}
      </div>
      <span class="hora">${esc(horaDe(item.instante))}</span>
    </div>`;
}

// -------------------------------------------------------------- calendário

async function desenharCalendario() {
  const ano = mesVisivel.getFullYear();
  const mes = mesVisivel.getMonth() + 1;

  $('nomeMes').textContent = `${MESES[mes - 1]} de ${ano}`;

  const [itens, feriados] = await Promise.all([
    window.api.calendario(ano, mes),
    window.api.feriados(ano, config.padraoCalendario || 'bancario'),
  ]);

  const porDia = new Map();
  for (const item of itens) {
    if (!porDia.has(item.chave)) porDia.set(item.chave, []);
    porDia.get(item.chave).push(item);
  }
  const mapaFeriados = new Map(feriados.map((f) => [f.chave, f]));

  const primeiro = new Date(ano, mes - 1, 1);
  const totalDias = new Date(ano, mes, 0).getDate();
  const hoje = chaveDe(new Date());

  const celulas = SIGLAS.map((s) => `<div class="rotulo">${s}</div>`);
  for (let i = 0; i < primeiro.getDay(); i++) celulas.push('<div class="celula vazia"></div>');

  for (let dia = 1; dia <= totalDias; dia++) {
    const data = new Date(ano, mes - 1, dia);
    const chave = chaveDe(data);
    const feriado = mapaFeriados.get(chave);
    const classes = ['celula'];
    if (data.getDay() === 0 || data.getDay() === 6) classes.push('fim-de-semana');
    if (feriado) classes.push('feriado');
    if (chave === hoje) classes.push('hoje');

    const marcadores = (porDia.get(chave) || []).slice(0, 3).map((i) => `
      <div class="ponto" title="${esc(i.titulo)}">
        <span class="bolinha" style="background:${esc(i.cor)}"></span>
        <span>${esc(i.titulo)}</span>
      </div>`).join('');

    const excedente = (porDia.get(chave) || []).length - 3;

    celulas.push(`
      <div class="${classes.join(' ')}">
        <div class="numero">${dia}</div>
        ${feriado ? `<div class="nome-feriado">${esc(feriado.nome)}${feriado.meioExpediente ? ' (meio exp.)' : ''}</div>` : ''}
        ${marcadores}
        ${excedente > 0 ? `<div class="ponto" style="color:var(--texto-apagado)">+${excedente}</div>` : ''}
      </div>`);
  }

  $('gradeCalendario').innerHTML = celulas.join('');
}

$('mesAnterior').addEventListener('click', () => {
  mesVisivel = new Date(mesVisivel.getFullYear(), mesVisivel.getMonth() - 1, 1);
  desenharCalendario();
});
$('mesSeguinte').addEventListener('click', () => {
  mesVisivel = new Date(mesVisivel.getFullYear(), mesVisivel.getMonth() + 1, 1);
  desenharCalendario();
});
$('mesHoje').addEventListener('click', () => {
  mesVisivel = new Date();
  desenharCalendario();
});

// ------------------------------------------------------------ meus avisos

async function carregarAvisos() {
  avisos = await window.api.listarAvisos();
  const alvo = $('listaAvisos');

  if (avisos.length === 0) {
    alvo.innerHTML = `
      <div class="vazio">
        <div class="icone">🔔</div>
        <p>Você ainda não cadastrou nenhum aviso.</p>
        <button class="botao primario" id="btnVazio">Criar o primeiro</button>
      </div>`;
    $('btnVazio').addEventListener('click', () => abrirModal());
    return;
  }

  alvo.innerHTML = avisos.map((a) => {
    const proxima = a.proxima
      ? `Próximo: ${formatarDia(a.proxima.chaveEfetiva)} às ${horaDe(a.proxima.instante)}` +
        (a.proxima.legenda ? ` · ${esc(a.proxima.legenda)}` : '')
      : 'Sem próximas ocorrências';

    return `
      <div class="cartao ${a.ativo === false ? 'inativo' : ''}" style="border-left-color:${esc(a.cor)}">
        <span style="font-size:22px">${esc(a.emoji)}</span>
        <div class="info">
          <div class="nome">
            ${esc(a.titulo)}
            ${a.categoria ? `<span class="etiqueta">${esc(a.categoria)}</span>` : ''}
          </div>
          <div class="regra">${esc(a.descricaoRegra)} às ${esc(a.hora)}</div>
          <div class="proxima">${proxima}</div>
        </div>
        <div class="acoes">
          <label class="interruptor" title="Ativar ou desativar">
            <input type="checkbox" data-ativo="${esc(a.id)}" ${a.ativo === false ? '' : 'checked'}>
            <span class="trilho"></span>
          </label>
          <button class="botao pequeno" data-editar="${esc(a.id)}">Editar</button>
          <button class="botao pequeno" data-duplicar="${esc(a.id)}" title="Duplicar">⧉</button>
        </div>
      </div>`;
  }).join('');

  alvo.querySelectorAll('[data-editar]').forEach((b) =>
    b.addEventListener('click', () => abrirModal(avisos.find((a) => a.id === b.dataset.editar))));
  alvo.querySelectorAll('[data-duplicar]').forEach((b) =>
    b.addEventListener('click', async () => { await window.api.duplicarAviso(b.dataset.duplicar); recarregar(); }));
  alvo.querySelectorAll('[data-ativo]').forEach((c) =>
    c.addEventListener('change', async () => {
      await window.api.alternarAtivo(c.dataset.ativo, c.checked);
      recarregar();
    }));
}

// ----------------------------------------------------------------- modal

function montarEscolhas() {
  $('fCores').innerHTML = CORES.map((c) =>
    `<div class="cor" data-cor="${c}" style="background:${c}"></div>`).join('');
  $('fEmojis').innerHTML = EMOJIS.map((e) =>
    `<div class="emoji-opcao" data-emoji="${e}">${e}</div>`).join('');
  $('fDiasSemana').innerHTML = SIGLAS.map((s, i) =>
    `<div class="escolha" data-dia="${i}">${s}</div>`).join('');

  $('fCores').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-cor]');
    if (!alvo) return;
    $('fCores').querySelectorAll('.cor').forEach((c) => c.classList.remove('marcada'));
    alvo.classList.add('marcada');
  });
  $('fEmojis').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-emoji]');
    if (!alvo) return;
    $('fEmojis').querySelectorAll('.emoji-opcao').forEach((c) => c.classList.remove('marcada'));
    alvo.classList.add('marcada');
  });
  $('fDiasSemana').addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-dia]');
    if (!alvo) return;
    alvo.classList.toggle('marcada');
    atualizarPrevisao();
  });
}

const corEscolhida = () => $('fCores').querySelector('.marcada')?.dataset.cor || CORES[0];
const emojiEscolhido = () => $('fEmojis').querySelector('.marcada')?.dataset.emoji || EMOJIS[0];
const diasEscolhidos = () =>
  [...$('fDiasSemana').querySelectorAll('.marcada')].map((d) => Number(d.dataset.dia));

function marcar(container, seletor) {
  container.querySelectorAll('.marcada').forEach((e) => e.classList.remove('marcada'));
  const alvo = container.querySelector(seletor);
  if (alvo) alvo.classList.add('marcada');
}

function abrirModal(aviso = null) {
  editando = aviso;
  $('tituloModal').textContent = aviso ? 'Editar aviso' : 'Novo aviso';
  $('btnExcluir').hidden = !aviso;

  $('fTitulo').value = aviso?.titulo || '';
  $('fDescricao').value = aviso?.descricao || '';
  $('fCategoria').value = aviso?.categoria || '';
  $('fHora').value = aviso?.hora || '09:00';
  $('fDataInicio').value = aviso?.dataInicio || chaveDe(new Date());

  marcar($('fCores'), `[data-cor="${aviso?.cor || CORES[0]}"]`);
  marcar($('fEmojis'), `[data-emoji="${aviso?.emoji || EMOJIS[0]}"]`);
  $('fDiasSemana').querySelectorAll('.marcada').forEach((e) => e.classList.remove('marcada'));

  const ajuste = aviso?.ajuste || {};
  $('fCalendario').value = ajuste.calendario || config.padraoCalendario || 'bancario';
  $('fFimDeSemana').value = ajuste.fimDeSemana || config.padraoFimDeSemana || 'antecipar';
  $('fFeriado').value = ajuste.feriado || config.padraoFeriado || 'antecipar';

  aplicarRRuleNoFormulario(aviso?.rrule || '');
  trocarCamposDeRepeticao();
  atualizarPrevisao();
  $('modal').classList.add('aberto');
  $('fTitulo').focus();
}

/** Faz o caminho inverso: da RRULE salva para os campos do formulário. */
function aplicarRRuleNoFormulario(rrule) {
  $('fRRule').value = rrule;
  $('fFimTipo').value = 'nunca';
  $('fFimData').hidden = true;
  $('fFimContagem').hidden = true;

  if (!rrule) { $('fTipo').value = 'unico'; return; }

  const p = {};
  for (const pedaco of rrule.replace(/^RRULE:/i, '').split(';')) {
    const [k, v] = pedaco.split('=');
    if (k && v) p[k.toUpperCase()] = v.toUpperCase();
  }

  if (p.COUNT) { $('fFimTipo').value = 'contagem'; $('fFimContagem').value = p.COUNT; $('fFimContagem').hidden = false; }
  else if (p.UNTIL) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(p.UNTIL);
    if (m) { $('fFimTipo').value = 'data'; $('fFimData').value = `${m[1]}-${m[2]}-${m[3]}`; $('fFimData').hidden = false; }
  }

  const intervalo = p.INTERVAL || '1';

  if (p.FREQ === 'DAILY') { $('fTipo').value = 'diario'; return; }

  if (p.FREQ === 'WEEKLY') {
    const dias = (p.BYDAY || '').split(',').filter(Boolean);
    const uteis = ['MO', 'TU', 'WE', 'TH', 'FR'];
    if (dias.length === 5 && uteis.every((d) => dias.includes(d))) { $('fTipo').value = 'diasUteis'; return; }
    $('fTipo').value = 'semanal';
    const mapa = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    dias.forEach((d) => $('fDiasSemana').querySelector(`[data-dia="${mapa[d]}"]`)?.classList.add('marcada'));
    return;
  }

  if (p.FREQ === 'MONTHLY') {
    if (p.BYMONTHDAY === '-1') { $('fTipo').value = 'ultimoDia'; return; }
    if (p.BYMONTHDAY) {
      $('fTipo').value = 'mensal';
      $('fDiaDoMes').value = p.BYMONTHDAY;
      $('fIntervaloMes').value = ['1', '2', '3', '6'].includes(intervalo) ? intervalo : '1';
      return;
    }
    const m = /^(-?\d+)([A-Z]{2})$/.exec(p.BYDAY || '');
    if (m) {
      $('fTipo').value = 'nEsimo';
      $('fOrdem').value = m[1];
      $('fDiaSemanaNEsimo').value = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }[m[2]];
      return;
    }
  }

  if (p.FREQ === 'YEARLY' && p.BYMONTH) { $('fTipo').value = 'anual'; return; }

  $('fTipo').value = 'personalizado';
}

function trocarCamposDeRepeticao() {
  const tipo = $('fTipo').value;
  $('grupoSemanal').hidden = tipo !== 'semanal';
  $('grupoMensal').hidden = tipo !== 'mensal';
  $('grupoNEsimo').hidden = tipo !== 'nEsimo';
  $('grupoPersonalizado').hidden = tipo !== 'personalizado';
  $('avisoDia31').hidden = !(tipo === 'mensal' && Number($('fDiaDoMes').value) >= 29);
}

/** Monta a RRULE a partir dos campos. Espelha o montarRRule do processo principal. */
function rruleDoFormulario() {
  const tipo = $('fTipo').value;
  if (tipo === 'unico') return '';
  if (tipo === 'personalizado') return $('fRRule').value.trim();

  const sufixo = [];
  if ($('fFimTipo').value === 'contagem') sufixo.push(`COUNT=${$('fFimContagem').value}`);
  if ($('fFimTipo').value === 'data' && $('fFimData').value) {
    sufixo.push(`UNTIL=${$('fFimData').value.replace(/-/g, '')}T000000Z`);
  }
  const fim = sufixo.length ? `;${sufixo.join(';')}` : '';
  const siglas = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  switch (tipo) {
    case 'diario': return `FREQ=DAILY${fim}`;
    case 'diasUteis': return `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR${fim}`;
    case 'semanal': {
      const dias = diasEscolhidos();
      const lista = (dias.length ? dias : [new Date($('fDataInicio').value + 'T00:00').getDay()])
        .map((d) => siglas[d]).join(',');
      return `FREQ=WEEKLY;BYDAY=${lista}${fim}`;
    }
    case 'mensal': {
      const passo = $('fIntervaloMes').value !== '1' ? `;INTERVAL=${$('fIntervaloMes').value}` : '';
      return `FREQ=MONTHLY;BYMONTHDAY=${$('fDiaDoMes').value}${passo}${fim}`;
    }
    case 'ultimoDia': return `FREQ=MONTHLY;BYMONTHDAY=-1${fim}`;
    case 'nEsimo': return `FREQ=MONTHLY;BYDAY=${$('fOrdem').value}${siglas[$('fDiaSemanaNEsimo').value]}${fim}`;
    case 'anual': {
      const [, mes, dia] = $('fDataInicio').value.split('-');
      return `FREQ=YEARLY;BYMONTH=${Number(mes)};BYMONTHDAY=${Number(dia)}${fim}`;
    }
    default: return '';
  }
}

function rascunhoAtual() {
  return {
    titulo: $('fTitulo').value.trim() || 'Sem título',
    descricao: $('fDescricao').value.trim(),
    categoria: $('fCategoria').value.trim(),
    cor: corEscolhida(),
    emoji: emojiEscolhido(),
    hora: $('fHora').value || '09:00',
    dataInicio: $('fDataInicio').value || chaveDe(new Date()),
    rrule: rruleDoFormulario(),
    ajuste: {
      calendario: $('fCalendario').value,
      fimDeSemana: $('fFimDeSemana').value,
      feriado: $('fFeriado').value,
    },
  };
}

/* A pré-visualização em tempo real é o que impede o usuário descobrir só daqui a um mês
   que a regra ficou diferente do que ele queria. */
let timerPrevisao = null;
function atualizarPrevisao() {
  clearTimeout(timerPrevisao);
  timerPrevisao = setTimeout(async () => {
    const resultado = await window.api.previsao(rascunhoAtual());
    const alvo = $('previsao');

    if (!resultado.ok) {
      alvo.innerHTML = `<div class="erro">⚠️ Regra inválida: ${esc(resultado.erro)}</div>`;
      return;
    }
    if (resultado.datas.length === 0) {
      alvo.innerHTML = `
        <div class="frase"><span class="rotulo">Regra:</span> ${esc(resultado.descricao)}</div>
        <div class="erro">Esta regra não gera nenhuma data futura.</div>`;
      return;
    }

    alvo.innerHTML = `
      <div class="frase"><span class="rotulo">Regra:</span> ${esc(resultado.descricao)}</div>
      <ul>${resultado.datas.map((d) => `
        <li>
          <span class="marcador">•</span>
          <span>${esc(formatarDia(d.chaveEfetiva))} às ${esc(horaDe(d.instante))}</span>
          ${d.ajustado ? `<span style="color:var(--alerta);font-size:12px">↩ ${esc(d.legenda)}</span>` : ''}
        </li>`).join('')}
      </ul>`;
  }, 180);
}

['fTitulo', 'fHora', 'fDataInicio', 'fTipo', 'fDiaDoMes', 'fIntervaloMes', 'fOrdem',
  'fDiaSemanaNEsimo', 'fRRule', 'fCalendario', 'fFimDeSemana', 'fFeriado',
  'fFimTipo', 'fFimData', 'fFimContagem'].forEach((id) => {
  $(id).addEventListener('input', () => { trocarCamposDeRepeticao(); atualizarPrevisao(); });
  $(id).addEventListener('change', () => { trocarCamposDeRepeticao(); atualizarPrevisao(); });
});

$('fFimTipo').addEventListener('change', () => {
  $('fFimData').hidden = $('fFimTipo').value !== 'data';
  $('fFimContagem').hidden = $('fFimTipo').value !== 'contagem';
});

$('btnNovo').addEventListener('click', () => abrirModal());
$('btnFecharModal').addEventListener('click', fecharModal);
$('btnCancelar').addEventListener('click', fecharModal);
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) fecharModal(); });

function fecharModal() {
  $('modal').classList.remove('aberto');
  editando = null;
}

$('btnSalvar').addEventListener('click', async () => {
  const rascunho = rascunhoAtual();
  if (!$('fTitulo').value.trim()) { $('fTitulo').focus(); return; }
  await window.api.salvarAviso(editando ? { ...rascunho, id: editando.id } : rascunho);
  fecharModal();
  recarregar();
});

$('btnExcluir').addEventListener('click', async () => {
  if (!editando) return;
  await window.api.excluirAviso(editando.id);
  fecharModal();
  recarregar();
});

// --------------------------------------------------------- configurações

async function carregarConfig() {
  config = await window.api.obterConfig();
  $('versao').textContent = `v${config.versao}`;
  $('cfgIniciar').checked = config.iniciarComWindows !== false;
  $('cfgAtualizar').checked = config.atualizacaoAutomatica !== false;
  $('cfgCinzas').checked = config.quartaDeCinzasComoUtil !== false;
  $('cfgTolerancia').value = String(config.toleranciaAvisosPerdidosDias ?? 3);
  $('cfgCalendario').value = config.padraoCalendario || 'bancario';
  $('cfgFimDeSemana').value = config.padraoFimDeSemana || 'antecipar';
  $('caminhoDados').textContent = config.caminhoDados || '';
  desenharFeriados();
}

function desenharFeriados() {
  const lista = config.feriadosPersonalizados || [];
  $('listaFeriados').innerHTML = lista.length === 0
    ? '<span style="color:var(--texto-apagado);font-size:12px">Nenhum feriado municipal cadastrado.</span>'
    : lista.map((d) => {
      const [a, m, dd] = d.split('-');
      return `<span class="etiqueta-feriado">${dd}/${m}/${a}<button data-remover="${d}">✕</button></span>`;
    }).join('');

  $('listaFeriados').querySelectorAll('[data-remover]').forEach((b) =>
    b.addEventListener('click', async () => {
      const restantes = (config.feriadosPersonalizados || []).filter((d) => d !== b.dataset.remover);
      config = await window.api.salvarConfig({ feriadosPersonalizados: restantes });
      desenharFeriados();
      recarregar();
    }));
}

$('btnAddFeriado').addEventListener('click', async () => {
  const data = $('novoFeriado').value;
  if (!data) return;
  const atuais = config.feriadosPersonalizados || [];
  if (atuais.includes(data)) return;
  config = await window.api.salvarConfig({ feriadosPersonalizados: [...atuais, data].sort() });
  $('novoFeriado').value = '';
  desenharFeriados();
  recarregar();
});

[['cfgIniciar', 'iniciarComWindows'], ['cfgAtualizar', 'atualizacaoAutomatica'],
  ['cfgCinzas', 'quartaDeCinzasComoUtil']].forEach(([id, chave]) => {
  $(id).addEventListener('change', async () => {
    config = await window.api.salvarConfig({ [chave]: $(id).checked });
    recarregar();
  });
});

$('cfgTolerancia').addEventListener('change', async () => {
  config = await window.api.salvarConfig({ toleranciaAvisosPerdidosDias: Number($('cfgTolerancia').value) });
});
$('cfgCalendario').addEventListener('change', async () => {
  config = await window.api.salvarConfig({ padraoCalendario: $('cfgCalendario').value });
});
$('cfgFimDeSemana').addEventListener('change', async () => {
  config = await window.api.salvarConfig({ padraoFimDeSemana: $('cfgFimDeSemana').value });
});
$('btnAbrirPasta').addEventListener('click', () => window.api.abrirPastaDados());
$('janelaAgenda').addEventListener('change', carregarAgenda);

// ------------------------------------------------------------ atualização

function mostrarAtualizacao(estado) {
  if (!estado?.versaoPronta) { $('faixaAtualizacao').classList.remove('visivel'); return; }
  $('textoAtualizacao').textContent =
    `Versão ${estado.versaoPronta} baixada e pronta para instalar.`;
  $('faixaAtualizacao').classList.add('visivel');
}

$('btnAtualizar').addEventListener('click', async () => {
  const r = await window.api.reiniciarEAtualizar();
  if (!r.pode) {
    $('textoAtualizacao').textContent = `Reinício adiado: ${r.motivo}`;
  }
});

window.api.onAtualizacao(mostrarAtualizacao);
window.api.onRecarregar(() => recarregar());

// ------------------------------------------------------------------ início

async function recarregar() {
  await carregarConfig();
  await Promise.all([carregarAgenda(), carregarAvisos()]);
  if ($('painel-calendario').classList.contains('ativo')) desenharCalendario();
}

montarEscolhas();
recarregar();
window.api.estadoAtualizacao().then(mostrarAtualizacao);
