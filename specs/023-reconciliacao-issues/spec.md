# Feature Specification: Reconciliação das issues abertas

**Feature Branch**: `cursor/reconciliacao-issues-b101`

**Created**: 2026-12-01

**Status**: Draft (auditoria feita e lacunas pequenas corrigidas; o fechamento acontece no merge do PR)

**Input**: Pedido do usuário: trabalhar em todas as issues abertas do projeto Vitrine de forma que seja possível fechá-las e abrir novas issues para as próximas melhorias da ferramenta.

Decisões de 2026-12-01: a #124 (piloto Guavira Fotos) continua aberta, marcada como bloqueada pela autorização escrita da Guavira (`BLK-GUAVIRA-01`); a especificação registra a auditoria de cada issue com evidências, corrige as lacunas pequenas, fecha as issues entregues e deixa rascunhos das novas issues de melhoria.

Matriz de evidências em [`auditoria-issues.md`](auditoria-issues.md); rascunhos em [`novas-issues.md`](novas-issues.md).

## Ponto de partida

- Doze issues abertas em 2026-12-01. Onze (#34 a #38, da [spec 008](../008-portal-redesign/spec.md), e #39 a #44, da [spec 009](../009-modular-admin-platform/spec.md)) foram abertas em 2026-11-12, uma por fase do `tasks.md`. As duas `tasks.md` estão com todas as tarefas marcadas como feitas, mas os PRs que as entregaram não citaram `Closes #N`, então as issues ficaram abertas.
- A #124 está preparada (roteiro em [`docs/aquisicao/guavira-piloto.md`](../../docs/aquisicao/guavira-piloto.md), rascunho fictício em `content/vitrines/rascunho-guavira-fotos.json` e `test/guavira-piloto.test.mjs`), mas publicar depende de autorização humana.
- O repositório não tem modelo de PR em `.github/`, então nada lembra quem abre um PR de citar a issue.
- O ambiente de agentes usa Node 22 por padrão; com ele, `npm ci` recusa o projeto (`engines.node` exige `>=24.12.0 <25`) e `npm test` falha por falta de dependências, o que parece regressão sem ser.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Fechar as issues entregues com evidência (Priority: P1)

A pessoa mantenedora abre o PR de reconciliação e vê, para cada issue entregue, o critério de aceite, o arquivo ou teste que o comprova e o resultado da última execução. Ao mesclar, as issues entregues fecham sozinhas.

**Why this priority**: issues entregues e abertas escondem o que de fato falta e impedem planejar as próximas melhorias.

**Independent Test**: ler `auditoria-issues.md`, escolher uma issue e rodar os testes citados; conferir que o corpo do PR tem uma linha `Closes #N` para cada issue marcada como "Fechar".

**Acceptance Scenarios**:

1. **Given** uma issue cujas tarefas estão feitas e cujos critérios têm teste passando, **When** o PR é mesclado, **Then** a issue fecha com o link do PR.
2. **Given** um critério de aceite sem teste explícito, **When** a auditoria o encontra, **Then** o critério recebe um teste no mesmo PR ou vira rascunho de issue nova; nunca é marcado como coberto sem evidência.
3. **Given** um critério que o código atual cumpre de outra forma (por exemplo, suíte com outro nome), **When** a auditoria o registra, **Then** a matriz aponta onde está a cobertura e explica a diferença.

---

### User Story 2 - Manter aberta a issue bloqueada por passo humano (Priority: P1)

A pessoa mantenedora vê a #124 marcada como bloqueada, com o passo humano que falta e o que já está pronto, e sabe que ela não fecha neste PR.

**Why this priority**: fechar uma issue que depende de autorização de terceiros apagaria o lembrete do passo que falta.

**Independent Test**: conferir que a #124 aparece na matriz como "Manter aberta", com `BLK-GUAVIRA-01`, e que o corpo do PR não tem `Closes #124`.

**Acceptance Scenarios**:

1. **Given** a #124 sem autorização registrada, **When** o PR é mesclado, **Then** a #124 continua aberta.
2. **Given** a autorização da Guavira registrada, **When** alguém retoma a #124, **Then** encontra o roteiro e o checklist de publicação já prontos, sem precisar refazer a preparação.

---

### User Story 3 - Transformar lacunas em issues novas (Priority: P2)

A pessoa mantenedora encontra em `novas-issues.md` rascunhos prontos para colar no GitHub (título, contexto, escopo, critérios de aceite), um para cada lacuna que não coube neste PR.

**Why this priority**: as lacunas viram o próximo ciclo de melhorias; sem rascunho, elas se perdem no histórico do PR.

**Independent Test**: abrir uma issue no GitHub colando um rascunho, sem editar, e conferir que ela é compreensível sozinha.

**Acceptance Scenarios**:

1. **Given** uma lacuna registrada na matriz como "issue nova", **When** a pessoa lê `novas-issues.md`, **Then** encontra um rascunho com a origem da lacuna (issue e critério) e critérios de aceite verificáveis.
2. **Given** o repositório sem modelo de PR, **When** a pessoa lê os rascunhos, **Then** encontra uma issue para criar o modelo com o lembrete `Closes #N`.

### Edge Cases

- Issue com tarefas marcadas como feitas, mas critério sem teste: entra como lacuna (corrigida no PR ou rascunho de issue nova), nunca como coberta.
- Critério que mudou de forma por especificações posteriores (por exemplo, a área de atuação que saiu do assistente e foi para Configurações na spec 020): a matriz registra o comportamento atual e a especificação que o mudou.
- Limite citado numa tarefa antiga e que não é mais verificado por nenhum teste (por exemplo, o orçamento do Worker): registrado como lacuna, sem bloquear o fechamento se o critério de aceite da issue foi cumprido.
- Testes falhando por ambiente (versão do Node, dependências não instaladas): a auditoria registra o ambiente usado e não conta essas falhas como regressão.
- Issue nova aberta durante a auditoria: fica fora deste PR; entra numa próxima reconciliação.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A auditoria DEVE cobrir todas as issues abertas no momento da reconciliação (#34 a #44 e #124), uma linha por issue.
- **FR-002**: Cada linha DEVE trazer os critérios de aceite da issue, a evidência (arquivo, rota, migração ou teste), o resultado da última execução dos testes citados e a decisão: "Fechar" ou "Manter aberta".
- **FR-003**: Uma issue só PODE ser marcada "Fechar" quando todos os critérios de aceite têm evidência no código e os testes citados passam.
- **FR-004**: Um critério sem teste explícito DEVE receber teste no PR de reconciliação, quando a correção for pequena (um teste ou um trecho de documentação), ou virar rascunho de issue nova.
- **FR-005**: A issue bloqueada por passo humano DEVE ficar "Manter aberta", com o identificador do bloqueio e o que já está pronto.
- **FR-006**: O corpo do PR DEVE ter uma linha `Closes #N` para cada issue "Fechar" e nenhuma para issue "Manter aberta".
- **FR-007**: A verificação DEVE rodar `npm test`, `npm run build` e `npx --yes wrangler@4.158.0 deploy --dry-run` na versão de Node exigida pelo projeto e registrar o resultado e a versão usada.
- **FR-008**: O status de verificação da auditoria de design da spec 008 (`docs/portal-redesign-audit.md`, T028) DEVE listar cada achado `AUD-001` a `AUD-010` com status, evidência e teste.
- **FR-009**: Os rascunhos de issues novas DEVEM ser autocontidos (título, contexto, escopo, fora de escopo, critérios de aceite, origem) e em português, prontos para colar no GitHub.
- **FR-010**: A reconciliação NÃO DEVE publicar dados reais da Guavira, fazer deploy remoto nem alterar issues diretamente no GitHub.

### Key Entities

- **Issue**: item aberto no GitHub com número, título, critérios de aceite e especificação de origem.
- **Evidência**: arquivo, rota, migração ou teste que comprova um critério, com o resultado da última execução.
- **Lacuna**: critério sem evidência suficiente, ou limite antigo sem verificação; corrigida no PR ou transformada em rascunho de issue.
- **Bloqueio humano**: passo que só uma pessoa pode cumprir (por exemplo, `BLK-GUAVIRA-01`), que mantém a issue aberta.
- **Rascunho de issue**: texto pronto para abrir uma issue nova, ligado à lacuna de origem.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% das issues abertas em 2026-12-01 aparecem na matriz com decisão.
- **SC-002**: Depois do merge, ficam abertas só as issues marcadas "Manter aberta" (hoje, uma: a #124).
- **SC-003**: Todo critério de uma issue marcada "Fechar" aponta para pelo menos uma evidência verificável; nenhum aparece como "coberto" sem arquivo ou teste citado.
- **SC-004**: A suíte completa passa sem falhas na versão de Node exigida, com o número de testes registrado.
- **SC-005**: Cada lacuna não corrigida no PR tem um rascunho de issue correspondente.

## Assumptions

- O `gh` disponível para agentes é só leitura; o fechamento acontece pelo merge do PR com `Closes #N`, e as issues novas são abertas pela pessoa mantenedora a partir dos rascunhos.
- As especificações posteriores (010 a 022) podem ter mudado comportamentos das specs 008 e 009; vale o comportamento atual, desde que o critério de aceite da issue continue cumprido.
- A verificação visual em 1280 e 375 px fica fora desta reconciliação; os critérios visuais das issues são conferidos pelos contratos de CSS e marcação já testados.
- Sem deploy remoto: o dry-run do Wrangler é a evidência de empacotamento (Cloudflare continua sem autenticação configurada).
