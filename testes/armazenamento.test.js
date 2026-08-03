'use strict';

/**
 * Testes da persistência. Node puro, sem Electron.
 *
 * O foco aqui é PERDA DE DADOS. Este arquivo é a única cópia dos avisos do usuário, o app
 * se atualiza sozinho e ninguém está por perto para consertar nada — então cada caminho
 * que possa apagar ou sobrescrever dados precisa de teste.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const armazenamento = require('../src/main/armazenamento');

let passou = 0;
const falhas = [];
let grupoAtual = '';

function grupo(nome) {
  grupoAtual = nome;
  console.log(`\n\x1b[1m${nome}\x1b[0m`);
}

function ok(descricao, obtido, esperado) {
  const a = JSON.stringify(obtido);
  const b = JSON.stringify(esperado);
  if (a === b) {
    passou++;
    console.log(`  \x1b[32m✓\x1b[0m ${descricao}`);
  } else {
    falhas.push({ grupo: grupoAtual, descricao });
    console.log(`  \x1b[31m✗\x1b[0m ${descricao}`);
    console.log(`      esperado: ${b}`);
    console.log(`      obtido:   ${a}`);
  }
}

/** Cada bloco roda numa pasta temporária limpa. */
function pastaLimpa(nome) {
  const dir = path.join(os.tmpdir(), `avisos-teste-${nome}-${Date.now()}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const arquivoDe = (dir) => path.join(dir, 'dados.json');
const escrever = (dir, texto) => fs.writeFileSync(arquivoDe(dir), texto, 'utf8');
const ler = (dir) => JSON.parse(fs.readFileSync(arquivoDe(dir), 'utf8'));
const quarentenados = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith('dados.corrompido-'));

// ---------------------------------------------------------------------------
grupo('Criação e persistência básica');

{
  const dir = pastaLimpa('basico');
  armazenamento.inicializar(dir);

  ok('cria o dados.json na primeira execução', fs.existsSync(arquivoDe(dir)), true);
  ok('começa sem avisos', armazenamento.avisos().length, 0);
  ok('grava a versão do schema', ler(dir).versao, armazenamento.VERSAO_SCHEMA);

  const salvo = armazenamento.salvarAviso({ titulo: 'Pagar aluguel', hora: '08:00' });
  ok('gera um id ao salvar', typeof salvo.id === 'string' && salvo.id.length > 10, true);
  ok('aplica os padrões do aviso', salvo.ajuste.calendario, 'bancario');

  armazenamento.inicializar(dir); // simula fechar e reabrir o app
  ok('o aviso sobrevive a reabrir o app', armazenamento.avisos().length, 1);
  ok('o conteúdo é preservado', armazenamento.avisos()[0].titulo, 'Pagar aluguel');
}

// ---------------------------------------------------------------------------
grupo('Arquivo com BOM (o Bloco de Notas do Windows grava assim)');

{
  const dir = pastaLimpa('bom');
  armazenamento.inicializar(dir);
  armazenamento.salvarAviso({ titulo: 'Consulta médica' });

  // Reescreve exatamente como o Bloco de Notas faria: mesmo conteúdo, com BOM na frente.
  const conteudo = fs.readFileSync(arquivoDe(dir), 'utf8');
  escrever(dir, `﻿${conteudo}`);

  armazenamento.inicializar(dir);
  ok('lê o arquivo normalmente em vez de perder tudo', armazenamento.avisos().length, 1);
  ok('o aviso continua intacto', armazenamento.avisos()[0].titulo, 'Consulta médica');
  ok('nada foi mandado para a quarentena', quarentenados(dir).length, 0);
}

// ---------------------------------------------------------------------------
grupo('Arquivo corrompido nunca é sobrescrito em silêncio');

{
  const dir = pastaLimpa('corrompido');
  armazenamento.inicializar(dir);
  armazenamento.salvarAviso({ titulo: 'Reunião' });
  armazenamento.salvarAviso({ titulo: 'Aniversário' });

  // Trunca o arquivo pela metade, como aconteceria num desligamento no meio da escrita.
  const bom = fs.readFileSync(arquivoDe(dir), 'utf8');
  escrever(dir, bom.slice(0, Math.floor(bom.length / 2)));

  armazenamento.inicializar(dir);

  ok('põe o arquivo ilegível de lado antes de qualquer coisa', quarentenados(dir).length, 1);
  ok('recupera os avisos a partir do dados.bak.json', armazenamento.avisos().length, 2);
  ok('registra o caminho da quarentena no estado',
    typeof armazenamento.estado().arquivoEmQuarentena === 'string', true);

  const preservado = fs.readFileSync(path.join(dir, quarentenados(dir)[0]), 'utf8');
  ok('o conteúdo original truncado foi preservado como estava',
    preservado === bom.slice(0, Math.floor(bom.length / 2)), true);
}

// ---------------------------------------------------------------------------
grupo('Conclusão e soneca');

{
  const dir = pastaLimpa('ocorrencias');
  armazenamento.inicializar(dir);
  const aviso = armazenamento.salvarAviso({ titulo: 'Tomar remédio' });

  armazenamento.concluirOcorrencia(aviso.id, '2026-08-10');
  ok('marca a ocorrência como concluída',
    armazenamento.acharAviso(aviso.id).concluidos, ['2026-08-10']);

  armazenamento.concluirOcorrencia(aviso.id, '2026-08-10');
  ok('concluir duas vezes não duplica',
    armazenamento.acharAviso(aviso.id).concluidos.length, 1);

  armazenamento.adiarOcorrencia(aviso.id, '2026-08-11', 15);
  ok('grava a soneca', armazenamento.temSoneca(aviso.id, '2026-08-11'), true);

  armazenamento.inicializar(dir);
  ok('a soneca sobrevive a reiniciar o app (está em disco)',
    armazenamento.temSoneca(aviso.id, '2026-08-11'), true);

  armazenamento.concluirOcorrencia(aviso.id, '2026-08-11');
  ok('concluir cancela a soneca daquela ocorrência',
    armazenamento.temSoneca(aviso.id, '2026-08-11'), false);
}

// ---------------------------------------------------------------------------
grupo('Exclusão e limpeza de estado');

{
  const dir = pastaLimpa('exclusao');
  armazenamento.inicializar(dir);
  const a = armazenamento.salvarAviso({ titulo: 'Um' });
  const b = armazenamento.salvarAviso({ titulo: 'Dois' });

  armazenamento.adiarOcorrencia(a.id, '2026-08-10', 10);
  armazenamento.marcarDisparado(a.id, '2026-08-10', new Date());
  armazenamento.excluirAviso(a.id);

  ok('remove o aviso', armazenamento.avisos().length, 1);
  ok('não deixa o aviso errado para trás', armazenamento.avisos()[0].id, b.id);
  ok('limpa a soneca órfã', armazenamento.temSoneca(a.id, '2026-08-10'), false);
  ok('limpa o registro de disparo órfão', armazenamento.jaDisparou(a.id, '2026-08-10'), false);
}

// ---------------------------------------------------------------------------
grupo('Poda de registros antigos');

{
  const dir = pastaLimpa('poda');
  armazenamento.inicializar(dir);
  const aviso = armazenamento.salvarAviso({ titulo: 'Diário' });

  const antigo = new Date(Date.now() - 200 * 86400000);
  const recente = new Date(Date.now() - 2 * 86400000);
  armazenamento.marcarDisparado(aviso.id, '2025-01-01', antigo);
  armazenamento.marcarDisparado(aviso.id, '2026-08-01', recente);
  armazenamento.salvar();

  armazenamento.inicializar(dir);
  ok('descarta o disparo antigo', armazenamento.jaDisparou(aviso.id, '2025-01-01'), false);
  ok('mantém o disparo recente', armazenamento.jaDisparou(aviso.id, '2026-08-01'), true);
}

// ---------------------------------------------------------------------------
grupo('Migração de schema');

{
  const dir = pastaLimpa('migracao');

  // Arquivo de uma versão antiga: sem config, sem estado, campos faltando.
  escrever(dir, JSON.stringify({ versao: 1, avisos: [{ id: 'x', titulo: 'Antigo' }] }));
  armazenamento.inicializar(dir);

  ok('preserva os avisos existentes', armazenamento.avisos().length, 1);
  ok('preenche a config ausente com os padrões',
    armazenamento.config().padraoCalendario, 'bancario');
  ok('preenche o estado ausente', typeof armazenamento.estado().disparados, 'object');
  ok('carimba a versão atual do schema', ler(dir).versao, armazenamento.VERSAO_SCHEMA);
}

// ---------------------------------------------------------------------------

const total = passou + falhas.length;
console.log(`\n${'─'.repeat(60)}`);
if (falhas.length === 0) {
  console.log(`\x1b[32m\x1b[1m✓ ${passou}/${total} testes passaram\x1b[0m\n`);
} else {
  console.log(`\x1b[31m\x1b[1m✗ ${falhas.length} de ${total} testes falharam\x1b[0m`);
  for (const f of falhas) console.log(`  · [${f.grupo}] ${f.descricao}`);
  console.log('');
  process.exit(1);
}
