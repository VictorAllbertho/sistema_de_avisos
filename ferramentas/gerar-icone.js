'use strict';

/**
 * Gera build/icon.ico — ícone do app, do instalador e da bandeja.
 *
 *   node ferramentas/gerar-icone.js
 *
 * Desenha um sino branco sobre fundo azul, codifica em PNG (zlib do próprio Node) e
 * empacota vários tamanhos num .ico. Sem dependência de editor gráfico nem de biblioteca
 * externa, então o ícone pode ser regerado em qualquer máquina que rode o projeto.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TAMANHOS = [16, 24, 32, 48, 64, 128, 256];
const SUPERAMOSTRAGEM = 4; // antisserrilhado por média de 4x4 sub-pixels

// ---------------------------------------------------------------- desenho

const misturar = (a, b, t) => a + (b - a) * t;

/** O ponto (x, y), em coordenadas 0..1, está dentro do sino? */
function dentroDoSino(x, y) {
  const dx = Math.abs(x - 0.5);

  // Cabo: bolinha no topo.
  if (Math.hypot(x - 0.5, y - 0.163) <= 0.052) return true;

  // Corpo: domo arredondado que vai alargando para baixo. O expoente alto é o que dá a
  // silhueta côncava de sino — com expoente baixo o desenho vira um cone.
  const yTopo = 0.20;
  const yBase = 0.645;
  if (y >= yTopo && y <= yBase) {
    const t = (y - yTopo) / (yBase - yTopo);
    let largura = 0.315 * (0.26 + 0.74 * Math.pow(t, 2.4));

    // Arredonda o alto do domo em vez de deixá-lo cortado reto.
    const raioTopo = 0.315 * 0.26;
    const centroTopo = yTopo + raioTopo;
    if (y < centroTopo) {
      const limite = Math.sqrt(Math.max(0, raioTopo * raioTopo - (centroTopo - y) ** 2));
      largura = Math.min(largura, limite);
    }
    if (dx <= largura) return true;
  }

  // Aba: barra horizontal com cantos arredondados. O topo dela entra por baixo do corpo
  // de propósito — sem essa sobreposição fica uma emenda clara entre as duas formas.
  const abaTopo = 0.622;
  const abaBase = 0.700;
  const abaLargura = 0.345;
  const raio = 0.032;
  if (y >= abaTopo && y <= abaBase) {
    const interiorX = abaLargura - raio;
    const interiorTopo = abaTopo + raio;
    const interiorBase = abaBase - raio;
    if (dx <= interiorX) return true;
    const cy = y < interiorTopo ? interiorTopo : y > interiorBase ? interiorBase : y;
    if (Math.hypot(dx - interiorX, y - cy) <= raio) return true;
  }

  // Badalo.
  if (Math.hypot(x - 0.5, y - 0.783) <= 0.058) return true;

  return false;
}

/** Máscara do fundo: quadrado de cantos arredondados, como ícone moderno. */
function dentroDoFundo(x, y) {
  const raio = 0.21;
  const dx = Math.abs(x - 0.5);
  const dy = Math.abs(y - 0.5);
  const limite = 0.5 - raio;
  if (dx <= limite || dy <= limite) return dx <= 0.5 && dy <= 0.5;
  return Math.hypot(dx - limite, dy - limite) <= raio;
}

/** Pixels RGBA de um tamanho, com antisserrilhado por superamostragem. */
function desenhar(tamanho) {
  const pixels = Buffer.alloc(tamanho * tamanho * 4);
  const passo = 1 / (tamanho * SUPERAMOSTRAGEM);

  for (let py = 0; py < tamanho; py++) {
    for (let px = 0; px < tamanho; px++) {
      let cobFundo = 0;
      let cobSino = 0;

      for (let sy = 0; sy < SUPERAMOSTRAGEM; sy++) {
        for (let sx = 0; sx < SUPERAMOSTRAGEM; sx++) {
          const x = (px * SUPERAMOSTRAGEM + sx + 0.5) * passo;
          const y = (py * SUPERAMOSTRAGEM + sy + 0.5) * passo;
          if (dentroDoFundo(x, y)) cobFundo++;
          if (dentroDoSino(x, y)) cobSino++;
        }
      }

      const total = SUPERAMOSTRAGEM * SUPERAMOSTRAGEM;
      const alfaFundo = cobFundo / total;
      const alfaSino = (cobSino / total) * alfaFundo; // o sino não vaza para fora do fundo

      // Gradiente vertical azul → índigo.
      const t = py / (tamanho - 1 || 1);
      const fundoR = misturar(37, 79, t);
      const fundoG = misturar(99, 70, t);
      const fundoB = misturar(235, 229, t);

      const r = misturar(fundoR, 255, alfaSino);
      const g = misturar(fundoG, 255, alfaSino);
      const b = misturar(fundoB, 255, alfaSino);

      const i = (py * tamanho + px) * 4;
      pixels[i] = Math.round(r);
      pixels[i + 1] = Math.round(g);
      pixels[i + 2] = Math.round(b);
      pixels[i + 3] = Math.round(alfaFundo * 255);
    }
  }
  return pixels;
}

// ------------------------------------------------------------ codificação

const tabelaCRC = (() => {
  const tabela = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c;
  }
  return tabela;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = tabelaCRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(tipo, dados) {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

function paraPNG(pixels, tamanho) {
  const assinatura = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tamanho, 0);
  ihdr.writeUInt32BE(tamanho, 4);
  ihdr[8] = 8;  // bits por canal
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; // compressão
  ihdr[11] = 0; // filtro
  ihdr[12] = 0; // sem entrelaçamento

  // Cada linha leva um byte de filtro na frente (0 = sem filtro).
  const linhas = Buffer.alloc(tamanho * (tamanho * 4 + 1));
  for (let y = 0; y < tamanho; y++) {
    const destino = y * (tamanho * 4 + 1);
    linhas[destino] = 0;
    pixels.copy(linhas, destino + 1, y * tamanho * 4, (y + 1) * tamanho * 4);
  }

  return Buffer.concat([
    assinatura,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(linhas, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paraICO(imagens) {
  const cabecalho = Buffer.alloc(6);
  cabecalho.writeUInt16LE(0, 0); // reservado
  cabecalho.writeUInt16LE(1, 2); // 1 = ícone
  cabecalho.writeUInt16LE(imagens.length, 4);

  const entradas = [];
  let deslocamento = 6 + imagens.length * 16;

  for (const { tamanho, png } of imagens) {
    const entrada = Buffer.alloc(16);
    entrada[0] = tamanho >= 256 ? 0 : tamanho; // 0 significa 256
    entrada[1] = tamanho >= 256 ? 0 : tamanho;
    entrada[2] = 0; // paleta
    entrada[3] = 0; // reservado
    entrada.writeUInt16LE(1, 4);  // planos
    entrada.writeUInt16LE(32, 6); // bits por pixel
    entrada.writeUInt32LE(png.length, 8);
    entrada.writeUInt32LE(deslocamento, 12);
    entradas.push(entrada);
    deslocamento += png.length;
  }

  return Buffer.concat([cabecalho, ...entradas, ...imagens.map((i) => i.png)]);
}

// ---------------------------------------------------------------- execução

const imagens = TAMANHOS.map((tamanho) => ({
  tamanho,
  png: paraPNG(desenhar(tamanho), tamanho),
}));

const destino = path.join(__dirname, '..', 'build');
fs.mkdirSync(destino, { recursive: true });

const ico = paraICO(imagens);
fs.writeFileSync(path.join(destino, 'icon.ico'), ico);

// O PNG de 256 também serve para a bandeja e para o README.
fs.writeFileSync(path.join(destino, 'icon.png'), imagens[imagens.length - 1].png);

console.log(`build/icon.ico gerado — ${TAMANHOS.join(', ')} px, ${(ico.length / 1024).toFixed(1)} KB`);
