# Rascunhos de issues novas (reconciliação de 2026-12-01)

Lacunas encontradas em [auditoria-issues.md](auditoria-issues.md) que não couberam no PR de reconciliação. Cada bloco abaixo está pronto para colar numa issue nova no GitHub (título na primeira linha, corpo a partir de "Contexto"). No fim há um comentário sugerido para a #124, que continua aberta.

---

## 1. Modelo de PR com lembrete de `Closes #N`

**Título:** Modelo de PR com lembrete de `Closes #N` e checklist de verificação

### Contexto

Onze issues (#34 a #44) ficaram abertas por três semanas depois de entregues porque os PRs não citaram `Closes #N`. O repositório não tem `.github/PULL_REQUEST_TEMPLATE.md`.

### Escopo

- Criar `.github/PULL_REQUEST_TEMPLATE.md` em português com:
  - linha para `Closes #N` (ou `Parte de #N` quando a entrega é parcial);
  - checklist de verificação: `npm test`, `npm run build` e, quando mexer no Worker, `npx --yes wrangler@4.158.0 deploy --dry-run`;
  - campo para capturas em 1280 e 375 px quando houver mudança de interface (`AGENTS.md`);
  - lembrete de terminologia ("vitrine", nunca "catálogo" ou "cardápio").
- Citar o modelo em `docs/development.md`.

### Fora de escopo

- Automação que fecha issues sem PR.

### Critérios de aceite

- [ ] Um PR novo aberto pelo GitHub já vem com o modelo preenchível.
- [ ] O modelo não pede nada que o ambiente gratuito não consiga rodar.

**Origem:** spec 023, User Story 1.

---

## 2. Orçamento de tamanho do Worker

**Título:** Definir e testar o orçamento de tamanho do Worker

### Contexto

A T034 da spec 009 citava um orçamento do Worker "< 100 KiB comprimido", mas nenhum teste nem documento o verifica. Em 2026-12-01 o dry-run do Wrangler mostrou 855,23 KiB, ou 201,02 KiB em gzip, depois das specs 010 a 022. O limite do Workers Free é 3 MiB comprimido; o tempo de inicialização também conta.

### Escopo

- Decidir o orçamento (por exemplo, 400 KiB em gzip) e registrar o motivo em `docs/development.md`, ao lado do orçamento da vitrine pública.
- Criar um teste que mede o pacote do Worker (`workers/api.mjs` e importações) em gzip e falha acima do orçamento, no estilo de `test/storefront-budget.test.mjs`.
- Corrigir o texto da T034 em `specs/009-modular-admin-platform/tasks.md` para apontar o orçamento novo.

### Fora de escopo

- Quebrar o Worker em vários Workers.

### Critérios de aceite

- [ ] `npm test` falha se o Worker passar do orçamento, com a medida no relatório.
- [ ] O orçamento e a medida de referência estão em `docs/development.md`.

**Origem:** #44, T034 (auditoria da spec 023).

---

## 3. Teste de rótulos acessíveis no editor

**Título:** Testar rótulos acessíveis nos campos dinâmicos do editor da vitrine

### Contexto

O achado AUD-007 da auditoria de design (`docs/portal-redesign-audit.md`) pedia rótulo (`<label>` ou `aria-label`) em todo campo criado dinamicamente no editor. O código de `web/portal/editor.js` usa rótulos, mas nenhum teste garante isso; os alvos de 44 px já são testados em `test/portal-inicio-vitrines.test.mjs`.

### Escopo

- Teste que renderiza o editor (como os testes de painel existentes) e confere que cada `input`, `select` e `textarea` de bloco e item tem nome acessível.
- Corrigir os campos sem rótulo que o teste encontrar.

### Critérios de aceite

- [ ] O teste falha se um campo dinâmico novo nascer sem nome acessível.
- [ ] A linha do AUD-007 em `docs/portal-redesign-audit.md` passa a citar o teste.

**Origem:** #38, AUD-007.

---

## 4. Limpeza da regra antiga `.brand img` no site de divulgação

**Título:** Remover a regra antiga `.brand img{width:32px;height:32px}` de `web/styles.css`

### Contexto

O achado AUD-010 apontou que, no `@media (max-width: 800px)` de `web/styles.css`, a regra `.brand img{width:32px;height:32px}` só não achata a logo porque `.brand .brand-logo` vem depois com especificidade maior. A regra continua lá em 2026-12-01.

### Escopo

- Remover a regra ou restringi-la ao que ainda a usa, sem mudar a aparência.
- Conferir o cabeçalho e o rodapé em 1280 e 375 px, nos temas claro e escuro, com capturas no PR.

### Critérios de aceite

- [ ] Nenhuma diferença visual nas capturas antes e depois.
- [ ] `test/portal-redesign-qa.test.mjs` e `test/marketing-build.test.mjs` passam.

**Origem:** #38, AUD-010.

---

## 5. Teste do fallback estático do site institucional

**Título:** Testar que o site institucional mantém o conteúdo estático quando o CMS falha

### Contexto

`loadPlatformCms()` em `web/app.js` busca `/api/public/platform-cms` e, se a rota falhar, mantém o HTML estático. O comportamento existe, mas nenhum teste o cobre (critério da #41).

### Escopo

- Teste com a rota respondendo erro, JSON inválido e seções vazias: a página continua com o conteúdo estático e sem erro no console.
- Teste com seções válidas: o conteúdo publicado substitui o estático.

### Critérios de aceite

- [ ] Os dois casos têm teste em `test/`.

**Origem:** #41, T018.

---

## 6. Node 24 no ambiente dos agentes

**Título:** Usar Node 24 por padrão no ambiente dos agentes de nuvem

### Contexto

O `package.json` exige Node `>=24.12.0 <25`, mas o ambiente dos agentes de nuvem sobe com Node 22. Com ele, `npm ci` recusa o projeto e `npm test` mostra dezenas de falhas por falta de dependências, o que parece regressão. Na reconciliação de 2026-12-01 foi preciso instalar o Node 24 com `nvm` a cada execução.

### Escopo

- Ajustar o ambiente dos agentes (painel de ambientes do Cursor) para Node 24 e `npm ci` na instalação.
- Registrar em `AGENTS.md` que os testes exigem Node 24.

### Critérios de aceite

- [ ] Um agente novo roda `npm test` sem instalar nada e a suíte passa.

**Origem:** spec 023, ambiente da verificação.

---

## Comentário sugerido para a #124 (continua aberta)

> Reconciliação de 2026-12-01 (spec 023): esta issue continua aberta, bloqueada pela autorização escrita da Guavira Fotos (`BLK-GUAVIRA-01`). O roteiro, o checklist de publicação e o rascunho fictício estão prontos em `docs/aquisicao/guavira-piloto.md` e `content/vitrines/rascunho-guavira-fotos.json`, e as dependências desejáveis (#117 e #118) já foram fechadas. Quando a autorização chegar, seguir a seção 3 do roteiro e registrar no PR só a data, o papel de quem autorizou e o escopo. Sugestão: marcar com um rótulo de bloqueio (por exemplo, `bloqueado`).
