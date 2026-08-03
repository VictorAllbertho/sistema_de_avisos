'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

/**
 * Persistência: um único JSON em %APPDATA%\Sistema de Avisos\dados.json.
 *
 * Sem SQLite e sem electron-store de propósito — nenhum módulo nativo para recompilar
 * no empacotamento, e a gravação atômica aqui faz o mesmo que a lib faria.
 *
 * MIGRAÇÃO DE SCHEMA É CRÍTICA neste app. Como ele se atualiza sozinho, uma versão nova
 * chega na máquina do usuário sem ninguém por perto para consertar nada. Toda mudança de
 * formato precisa de um degrau em `migrar()`.
 */

const VERSAO_SCHEMA = 1;

/** Depois de tantos dias, um registro de disparo já não serve para nada e é podado. */
const DIAS_RETENCAO_DISPARADOS = 60;

let caminhoPasta = null;
let dados = null;

// ---------------------------------------------------------------------------

function padrao() {
  return {
    versao: VERSAO_SCHEMA,
    avisos: [],
    config: {
      iniciarComWindows: true,
      padraoCalendario: 'bancario',
      padraoFimDeSemana: 'antecipar',
      padraoFeriado: 'antecipar',
      feriadosPersonalizados: [],
      quartaDeCinzasComoUtil: true,
      toleranciaAvisosPerdidosDias: 3,
      atualizacaoAutomatica: true,
      avisouSobreBandeja: false,
    },
    estado: {
      ultimaVerificacao: null,
      disparados: {},
      soneca: {},
      pausadoAte: null,
    },
  };
}

function arquivo() {
  return path.join(caminhoPasta, 'dados.json');
}

function arquivoBackup() {
  return path.join(caminhoPasta, 'dados.bak.json');
}

/**
 * Aplica os degraus de migração até a versão atual.
 * Cada `if` é um degrau e nunca deve ser removido — usuários pulam versões.
 */
function migrar(bruto) {
  const d = { ...padrao(), ...bruto };
  d.config = { ...padrao().config, ...(bruto.config || {}) };
  d.estado = { ...padrao().estado, ...(bruto.estado || {}) };
  d.avisos = Array.isArray(bruto.avisos) ? bruto.avisos : [];

  // if (d.versao === 1) { ...transformação...; d.versao = 2; }

  d.versao = VERSAO_SCHEMA;
  return d;
}

function lerArquivo(caminho) {
  if (!fs.existsSync(caminho)) return null;
  let texto = fs.readFileSync(caminho, 'utf8');

  // O Bloco de Notas do Windows grava UTF-8 COM BOM, e JSON.parse estoura no BOM.
  // Sem esta linha, um usuário que abrisse o dados.json para dar uma olhada e salvasse
  // perderia todos os avisos na próxima abertura do app.
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);

  if (!texto.trim()) return null;
  return JSON.parse(texto);
}

/**
 * Põe de lado um arquivo ilegível em vez de deixá-lo ser sobrescrito.
 *
 * Este é o único lugar onde os avisos do usuário existem. Se o arquivo não parsear,
 * partir para o padrão vazio e salvar por cima apagaria tudo de forma irreversível —
 * e, como o app se atualiza sozinho, sem ninguém por perto para perceber.
 */
function porDeLado(caminho) {
  if (!fs.existsSync(caminho)) return null;
  const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
  const destino = path.join(caminhoPasta, `dados.corrompido-${carimbo}.json`);
  try {
    fs.copyFileSync(caminho, destino);
    console.error(`[armazenamento] arquivo ilegível preservado em ${destino}`);
    return destino;
  } catch (e) {
    console.error('[armazenamento] não foi possível preservar o arquivo:', e.message);
    return null;
  }
}

/**
 * @param {string} pasta  Normalmente app.getPath('userData'). Recebido por parâmetro
 *                        para que os testes possam rodar sem o Electron.
 */
function inicializar(pasta) {
  caminhoPasta = pasta;
  fs.mkdirSync(caminhoPasta, { recursive: true });

  let bruto = null;
  let quarentena = null;

  try {
    bruto = lerArquivo(arquivo());
  } catch (e) {
    console.error('[armazenamento] dados.json ilegível, tentando o backup:', e.message);
    quarentena = porDeLado(arquivo());
    try {
      bruto = lerArquivo(arquivoBackup());
      if (bruto) console.log('[armazenamento] recuperado a partir de dados.bak.json');
    } catch (e2) {
      console.error('[armazenamento] backup também ilegível:', e2.message);
      porDeLado(arquivoBackup());
    }
  }

  dados = migrar(bruto || {});
  if (quarentena) dados.estado.arquivoEmQuarentena = quarentena;
  podarEstado();
  salvar();
  return dados;
}

/**
 * Gravação atômica: escreve num temporário e renomeia por cima. O rename é atômico no
 * sistema de arquivos, então um desligamento no meio da escrita nunca deixa o
 * dados.json truncado — no pior caso ele fica na versão anterior.
 */
function salvar() {
  if (!dados || !caminhoPasta) return;
  const destino = arquivo();
  const temporario = path.join(caminhoPasta, 'dados.tmp');

  const texto = JSON.stringify(dados, null, 2);
  fs.writeFileSync(temporario, texto, 'utf8');
  fs.renameSync(temporario, destino);

  // O backup é feito DEPOIS do rename, não antes: assim dados.bak.json é sempre cópia
  // fiel do último estado salvo com sucesso. Copiando antes, o backup ficaria uma
  // gravação atrasada e uma recuperação custaria ao usuário a última alteração feita.
  try {
    fs.copyFileSync(destino, arquivoBackup());
  } catch (e) {
    console.error('[armazenamento] não foi possível atualizar o backup:', e.message);
  }
}

/** Sem poda, `disparados` cresceria para sempre — um aviso diário são 365 chaves por ano. */
function podarEstado() {
  const limite = Date.now() - DIAS_RETENCAO_DISPARADOS * 86400000;
  for (const [chave, quando] of Object.entries(dados.estado.disparados)) {
    if (new Date(quando).getTime() < limite) delete dados.estado.disparados[chave];
  }
  const idsValidos = new Set(dados.avisos.map((a) => a.id));
  for (const chave of Object.keys(dados.estado.soneca)) {
    if (!idsValidos.has(chave.split(':')[0])) delete dados.estado.soneca[chave];
  }
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

const obter = () => dados;
const config = () => dados.config;
const estado = () => dados.estado;
const avisos = () => dados.avisos;
const acharAviso = (id) => dados.avisos.find((a) => a.id === id) || null;
const caminhoArquivo = () => arquivo();

/** Opções de feriado derivadas da configuração, do jeito que o motor de datas espera. */
function opcoesFeriado() {
  return {
    quartaDeCinzasComoUtil: dados.config.quartaDeCinzasComoUtil !== false,
    feriadosPersonalizados: dados.config.feriadosPersonalizados || [],
  };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

function salvarAviso(entrada) {
  const agora = new Date().toISOString();
  const existente = entrada.id ? acharAviso(entrada.id) : null;

  if (existente) {
    Object.assign(existente, entrada, { atualizadoEm: agora });
    salvar();
    return existente;
  }

  const novo = {
    id: randomUUID(),
    titulo: 'Sem título',
    descricao: '',
    categoria: '',
    cor: '#3b82f6',
    emoji: '🔔',
    hora: '09:00',
    dataInicio: new Date().toISOString().slice(0, 10),
    rrule: '',
    ajuste: {
      calendario: dados.config.padraoCalendario,
      fimDeSemana: dados.config.padraoFimDeSemana,
      feriado: dados.config.padraoFeriado,
    },
    ativo: true,
    concluidos: [],
    ...entrada,
    criadoEm: agora,
    atualizadoEm: agora,
  };
  dados.avisos.push(novo);
  salvar();
  return novo;
}

function excluirAviso(id) {
  const antes = dados.avisos.length;
  dados.avisos = dados.avisos.filter((a) => a.id !== id);
  for (const chave of Object.keys(dados.estado.soneca)) {
    if (chave.startsWith(`${id}:`)) delete dados.estado.soneca[chave];
  }
  for (const chave of Object.keys(dados.estado.disparados)) {
    if (chave.startsWith(`${id}:`)) delete dados.estado.disparados[chave];
  }
  salvar();
  return dados.avisos.length < antes;
}

/** Marca uma ocorrência como feita. Não afeta as próximas de um aviso recorrente. */
function concluirOcorrencia(avisoId, chaveOcorrencia) {
  const av = acharAviso(avisoId);
  if (!av) return false;
  if (!Array.isArray(av.concluidos)) av.concluidos = [];
  if (!av.concluidos.includes(chaveOcorrencia)) av.concluidos.push(chaveOcorrencia);
  delete dados.estado.soneca[`${avisoId}:${chaveOcorrencia}`];
  salvar();
  return true;
}

/** Adia uma ocorrência. Fica em disco, então sobrevive a reiniciar o PC e a uma atualização. */
function adiarOcorrencia(avisoId, chaveOcorrencia, minutos) {
  const quando = new Date(Date.now() + minutos * 60000);
  dados.estado.soneca[`${avisoId}:${chaveOcorrencia}`] = quando.toISOString();
  salvar();
  return quando;
}

/** Adia para um instante exato (opção "horário personalizado" do alerta). */
function adiarOcorrenciaAte(avisoId, chaveOcorrencia, instanteISO) {
  dados.estado.soneca[`${avisoId}:${chaveOcorrencia}`] = instanteISO;
  salvar();
}

function salvarConfig(parcial) {
  Object.assign(dados.config, parcial);
  salvar();
  return dados.config;
}

function registrarVerificacao(instante) {
  dados.estado.ultimaVerificacao = instante.toISOString();
  salvar();
}

function marcarDisparado(avisoId, chaveOcorrencia, instante) {
  dados.estado.disparados[`${avisoId}:${chaveOcorrencia}`] = instante.toISOString();
}

const jaDisparou = (avisoId, chaveOcorrencia) =>
  Boolean(dados.estado.disparados[`${avisoId}:${chaveOcorrencia}`]);

const temSoneca = (avisoId, chaveOcorrencia) =>
  Boolean(dados.estado.soneca[`${avisoId}:${chaveOcorrencia}`]);

module.exports = {
  VERSAO_SCHEMA,
  inicializar,
  migrar,
  salvar,
  obter,
  config,
  estado,
  avisos,
  acharAviso,
  caminhoArquivo,
  opcoesFeriado,
  salvarAviso,
  excluirAviso,
  concluirOcorrencia,
  adiarOcorrencia,
  adiarOcorrenciaAte,
  salvarConfig,
  registrarVerificacao,
  marcarDisparado,
  jaDisparou,
  temSoneca,
  podarEstado,
};
