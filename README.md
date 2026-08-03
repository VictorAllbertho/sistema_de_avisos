# Sistema de Avisos

Agenda com alertas para Windows. Você marca data e hora, e na hora certa uma janela grande
aparece na frente de tudo dizendo o que é. Fica na bandeja ao lado do relógio, inicia junto
com o Windows e se atualiza sozinho.

O diferencial: ele **antecipa o aviso quando a data cai em fim de semana ou feriado**, para
você ser avisado antes do prazo e não depois.

![Ícone](build/icon.png)

---

## Instalação

1. Baixe o `SistemaDeAvisos-Setup-x.y.z.exe` mais recente em **Releases**
2. Rode o instalador e siga as telas
3. Pronto — o app abre e fica na bandeja

> **O Windows vai mostrar uma tela azul dizendo "O Windows protegeu o seu computador".**
>
> Isso não é erro nem vírus. É o que o Windows faz com **qualquer** programa sem certificado
> de assinatura digital, que custa de R$ 1.000 a R$ 2.000 por ano.
>
> Clique em **Mais informações → Executar assim mesmo**. Só aparece uma vez por computador;
> as atualizações seguintes são aplicadas pelo próprio app e não passam por essa tela.

Para desinstalar, use Configurações → Aplicativos do Windows, normalmente.
**Desinstalar não apaga seus avisos.**

---

## Como funciona

### Antecipação em fim de semana e feriado

Cada aviso tem duas datas: a **teórica** (a regra pura, "todo dia 10") e a **efetiva** (depois
do ajuste). A tela sempre mostra as duas quando elas diferem, então nunca há mistério sobre
por que o aviso apareceu num dia diferente do combinado.

Exemplo real — "Pagar aluguel, todo dia 10", com antecipação ligada:

| Mês | Dia 10 cai em | Avisa em |
|---|---|---|
| março/2026 | terça | 10/03 |
| abril/2026 | sexta | 10/04 |
| **maio/2026** | **domingo** | **08/05 (sexta)** |
| junho/2026 | quarta | 10/06 |

A cascata continua até achar dia útil. Se o aviso cai num sábado e a sexta é feriado, ele
volta mais um dia. A direção é decidida pelo primeiro obstáculo e não muda no meio do
caminho — sem isso, "antecipar no fim de semana" e "adiar no feriado" ficariam se empurrando
para sempre.

### Dois calendários

| | Civil | Bancário (padrão) |
|---|---|---|
| Feriados nacionais de lei | sim | sim |
| Sexta-feira Santa | sim | sim |
| **Carnaval (segunda e terça)** | não | **sim** |
| **Corpus Christi** | não | **sim** |

Para conta e boleto, o que importa não é feriado de lei — é **dia útil bancário**. Carnaval e
Corpus Christi fecham banco sem serem feriado federal. Por isso o padrão é o bancário, e cada
aviso pode usar o outro.

Tudo é calculado offline pelo algoritmo de Meeus, incluindo Páscoa, Carnaval e Corpus Christi
de qualquer ano. Não depende de internet nem de tabela atualizada à mão. Feriados municipais
podem ser adicionados nas Configurações.

### Repetição

As regras usam o formato **RRULE da RFC 5545**, o mesmo padrão do Google Agenda e do Outlook.
O formulário monta a regra sozinho, e o modo avançado aceita a RRULE crua.

| No formulário | Vira |
|---|---|
| Todo mês, num dia fixo | `FREQ=MONTHLY;BYMONTHDAY=10` |
| Todo mês, no último dia | `FREQ=MONTHLY;BYMONTHDAY=-1` |
| Segunda terça do mês | `FREQ=MONTHLY;BYDAY=2TU` |
| Última sexta do mês | `FREQ=MONTHLY;BYDAY=-1FR` |
| De segunda a sexta | `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` |

> **Atenção ao dia 29, 30 e 31.** Pela especificação, "todo dia 31" **pula** os meses que não
> têm dia 31 — não avisa em fevereiro, abril, junho, setembro nem novembro. É o comportamento
> correto do padrão, mas costuma surpreender. Se você quer o fim de todo mês, use
> **"Todo mês, no último dia"**. O formulário avisa isso na hora.

O formulário mostra **as próximas 5 datas** em tempo real enquanto você preenche, já com os
ajustes aplicados. É assim que você confere se a regra ficou certa, em vez de descobrir daqui
a um mês.

### O alerta

Uma janela grande, centralizada, acima de tudo — inclusive de aplicativos em tela cheia.

- **Um aviso** → título em letra enorme, para ler de longe
- **Vários no mesmo horário** → viram lista na **mesma** janela, nunca várias janelas empilhadas
- **Concluído** marca aquela ocorrência como feita, sem afetar as próximas
- **Adiar** de 5 minutos a 1 dia; a soneca fica gravada em disco e sobrevive a reiniciar o PC

Uma notificação nativa do Windows dispara junto, então o aviso fica registrado na Central de
Ações mesmo se o PC estiver bloqueado.

### Se o PC estiver desligado na hora

Ao abrir, o app compara a última verificação com o horário atual e mostra numa lista única
tudo que venceu no intervalo. Avisos com mais de 3 dias são ignorados (ajustável), para o
retorno de umas férias não despejar quarenta janelas na tela.

---

## Privacidade

**Seus dados nunca saem do computador.** Sem conta, sem login, sem nuvem, sem sincronização,
sem telemetria. Tudo vive num único arquivo:

```
%APPDATA%\Sistema de Avisos\dados.json
```

A **única** chamada de rede do programa inteiro é um GET ao GitHub perguntando *"qual a última
versão?"*. Não envia dado nenhum, nem identificador, e falha em silêncio se não houver
internet. Dá para desligar nas Configurações. Sem internet o app funciona inteiro — só não
descobre que existe versão nova.

O arquivo é gravado de forma atômica (escreve num temporário e renomeia), e um
`dados.bak.json` guarda uma cópia fiel do último salvamento bem-sucedido. Se o `dados.json`
ficar ilegível, o app **põe o arquivo de lado** como `dados.corrompido-<data>.json` e recupera
do backup — nunca sobrescreve dados que não conseguiu ler.

---

## Desenvolvimento

```bash
npm install
npm test        # 91 testes, sem precisar abrir o app
npm start       # roda em modo desenvolvimento
npm run icone   # regera build/icon.ico por código
npm run dist    # gera dist/SistemaDeAvisos-Setup-x.y.z.exe
```

### Estrutura

```
src/main/            processo principal (Node)
  main.js              ciclo de vida, bandeja, instância única, IPC
  janelas.js           janela principal + janela única de alerta
  agendador.js         varredura de 30s, soneca, avisos perdidos
  recorrencia.js       RRULE + camada de antecipação
  feriados.js          calendários civil e bancário, calculados offline
  armazenamento.js     JSON atômico, migração de schema, quarentena
  atualizador.js       electron-updater
  preload.js           ponte contextBridge
src/renderer/        as telas (HTML/CSS/JS puro, sem framework)
testes/              Node puro, sem framework de teste
ferramentas/         gerador do ícone
```

Duas dependências de produção: `rrule` e `electron-updater`. Nenhuma nativa, nada para
recompilar no empacotamento.

### Decisões que parecem estranhas mas são de propósito

**Varredura de 30 segundos em vez de `setTimeout` de longo prazo.** O Windows suspende timers
quando o PC dorme e eles voltam a disparar de forma imprevisível ao acordar. Uma varredura
barata que pergunta "o que venceu desde a última vez?" é imune a suspensão, a mudança de
relógio e a horário de verão. Uma flag de reentrância impede varreduras sobrepostas.

**A RRULE descreve apenas datas; o horário fica num campo separado.** A biblioteca `rrule`
opera em UTC, o que é o tropeço clássico dela. Mantendo `DTSTART` na meia-noite UTC e
aplicando `aviso.hora` em horário local no final, uma virada de horário de verão nunca
desloca a data de um aviso, e 08:00 é sempre 08:00 no relógio da parede.

**Descritor de regras próprio em vez do `toText()` da biblioteca.** O pt-BR não vem pronto
nela e a montagem de frase é pensada em inglês, então regras compostas saem tortas. O
descritor daqui cobre tudo que os presets geram; o que fugir disso mostra a RRULE crua — uma
descrição aproximada seria pior que nenhuma, porque o usuário confiaria nela.

**A atualização nunca reinicia por cima de um aviso.** Se há alerta na tela ou soneca vencendo
nos próximos 5 minutos, o reinício cede a vez. A função do programa é avisar; perder um aviso
para instalar uma atualização seria o pior defeito possível.

---

## Publicando uma versão nova

```bash
# 1. suba a versão no package.json (ex.: 1.0.0 -> 1.0.1)
# 2. commit
git tag v1.0.1
git push --tags
```

O GitHub Actions builda numa máquina Windows, roda os testes e publica a Release com
`latest.yml`, o `.exe` e o `.blockmap`. Os apps instalados acham sozinhos na próxima
checagem — 30 segundos depois de abrir, e a cada 6 horas — baixam em segundo plano e mostram
uma faixa oferecendo reiniciar. O `.blockmap` faz o download trazer só os blocos que mudaram,
então uma correção pequena costuma custar poucos MB em vez dos 90.

> **O repositório precisa ser público.** O app instalado lê as Releases sem senha; num
> repositório privado seria preciso embutir um token do GitHub dentro do `.exe`, e qualquer
> pessoa que instalasse conseguiria extraí-lo.

> **`releaseType: release` no `build.publish` não é detalhe.** O padrão do electron-builder é
> criar a Release como **rascunho**, e rascunho é invisível para o `electron-updater` — o
> build passa, os arquivos sobem, e nenhum app instalado enxerga a atualização. Sem essa
> linha, a cadeia de atualização quebra em silêncio.

O destino das atualizações fica em `build.publish` no `package.json` — hoje aponta para
`VictorAllbertho/sistema_de_avisos`. Esse valor é gravado dentro do executável no momento do
build, então **trocar o repositório exige gerar um instalador novo**.

---

## Licença

MIT
