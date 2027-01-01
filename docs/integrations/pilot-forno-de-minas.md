# Roteiro e registro do piloto controlado — Pizzaria Forno de Minas

Data de criação: `2027-01-01`.
Vitrine piloto: **Pizzaria Forno de Minas** (`content/vitrines/forno-de-minas.json`, template `pizzeria-v1`, slug `forno-de-minas`, 4 categorias / 32 itens no arquivo base).
Referências: [`delivery-connectors-homologation.md`](delivery-connectors-homologation.md), [`specs/025-integracoes-delivery/`](../../specs/025-integracoes-delivery/spec.md) e [`ADR 0019`](../adr/0019-integracoes-externas-e-privacidade.md).

> **Aviso de transparência:** este registro separa rigorosamente o que foi **verificado localmente com mocks e arquivos simulados** do que permanece **pendente de aprovação de parceiro e execução com a loja piloto real**. Nenhuma loja real foi conectada e nenhuma publicação remota foi realizada.

## 1. Objetivo do piloto

Validar de ponta a ponta, com baixo risco e retorno imediato ao WhatsApp:

1. Importação assistida de cardápio (JSON/CSV) **sem OAuth**, com detecção de conflitos, revisão explícita de diff e aplicação ao rascunho **sem publicação automática**.
2. Redirecionamento na vitrine pública para **1 item mapeado** no iFood usando `?prato={dishId}` e fallback HTTPS seguro quando não houver ID.
3. Handoff assistido para **múltiplos itens** (ex.: pizza ou lanche + bebida), preservando quantidades, tamanhos/meio a meio/adicionais e oferecendo cópia confiável da lista (inclusive fallback `<textarea>` quando clipboard falha).
4. Desativação limpa com **retorno imediato ao WhatsApp** e comprovação de **zero dados pessoais** em métricas e logs e **zero vazamento de campos privados** no snapshot público.

## 2. Pré-condições

| Pré-condição | Ambiente local (mock) | Ambiente piloto real |
| --- | --- | --- |
| Arquivo base da vitrine `forno-de-minas.json` carregável e válido | Verificado (32 itens: 14 tradicionais, 11 especiais, 6 massas, 1 promoção) | Confirmar versão vigente publicada pelo lojista |
| WhatsApp de contingência ativo (`(31) 3582-8479` no arquivo base) | Confirmado no JSON local | Confirmar atendimento humano real no horário de teste |
| URL pública HTTPS oficial da loja no iFood | URL de referência usada nos testes: `https://www.ifood.com.br/delivery/belo-horizonte-mg/pizzaria-forno-de-minas/0f56a6a1-6301-430f-9544-128f339dc2bc` | Confirmar titularidade e slug atual da loja com o proprietário |
| URL pública HTTPS oficial na 99Food | Não definida no JSON base (usada apenas fixture fictícia nos testes) | Coletar link oficial e `app_shop_id` se a loja operar na 99Food |
| Autorização formal do responsável da Pizzaria Forno de Minas | Não aplicável (dados simulados) | **Pendente** |
| Aprovação de App Distribuído (iFood) / Open Platform (99Food) | Não aplicável (mocks locais) | **Pendente** (fora da trilha assistida sem OAuth) |

## 3. Roteiro passo a passo dos cenários

### Cenário A — Importação assistida sem OAuth, revisão de diff e aplicação ao rascunho

1. No painel da vitrine (**Configurações → Delivery / Integrações**), manter as conexões OAuth desconectadas.
2. No **Importador Assistido**, colar ou enviar um arquivo CSV/JSON contendo:
   - 1 item novo (ex.: `Refrigerante Guaraná 2L`, categoria `Bebidas`);
   - 1 item existente com preço atualizado e não protegido (ex.: `Lasanha Bolonhesa 750 g`);
   - 1 item existente com campo protegido (`externalProtectedFields: ['priceCents']`) divergente (ex.: `01. Alho e Óleo` mudando de `3990` para `4290`);
   - 1 linha inválida proposital (ex.: preço inválido ou link `javascript:alert(1)`).
3. Conferir:
   - A linha inválida é bloqueada com mensagem clara em português (`line`, `field`, `message`) e pode ser editada inline até validar;
   - A tela de revisão exibe **Anterior → Novo** com rótulos textuais explícitos (`Novo`, `Atualizado`, `Conflito protegido`, `Sem alterações`, `Ignorado`), sem depender só de cor;
   - O campo protegido **não** é sobrescrito sem confirmação manual.
4. Clicar em **Cancelar** e verificar que o rascunho original permanece 100% intacto.
5. Reabrir a prévia, marcar apenas os itens desejados e clicar em **Aplicar ao rascunho**.
6. Conferir:
   - O painel exibe aviso explícito: *“Rascunho atualizado. A vitrine publicada continua intacta até você clicar em Publicar.”*;
   - O snapshot publicado continua sem alterações até publicação manual;
   - Repetir a importação do mesmo arquivo não cria itens duplicados.

### Cenário B — Pedido com 1 item mapeado (`?prato={dishId}`) e fallback HTTPS

1. Habilitar **“Ativar redirecionamento no botão Avançar”** para o iFood com `storeUrl` HTTPS oficial e publicar a vitrine em staging/piloto.
2. Confirmar no artefato público compilado:
   - `menu.deliveryPlatforms.ifood` é objeto `{ storeUrl, enabled: true, checkoutMode: 'assisted_handoff' }` sem campo `provider`;
   - Item mapeado possui apenas `externalBridge.ifood = { itemId, itemUrl }` (sem `merchantId`, `externalCategoryId`, `syncedAt`, `externalRef` ou `externalProtectedFields`).
3. Na vitrine pública, selecionar **apenas 1 item mapeado** (ex.: `Pizza fatia + Refri 200 ml` com `itemId: 'dish-fatia-01'`).
4. Clicar em **Avançar** e escolher **Finalizar pelo iFood**:
   - Verificar que **Continuar pelo WhatsApp** continua visível como opção padrão;
   - Verificar que o link principal gerado é `https://www.ifood.com.br/delivery/belo-horizonte-mg/pizzaria-forno-de-minas/0f56a6a1-6301-430f-9544-128f339dc2bc?prato=dish-fatia-01`;
   - Verificar disparo apenas da métrica agregada `integration_checkout_ifood` (sem nome do item, preço ou dados do cliente).
5. Repetir o teste com **1 item sem `itemId` mapeado**:
   - Verificar que o link cai com segurança para a URL HTTPS da loja (`storeUrl`), sem quebrar nem gerar parâmetro vazio `?prato=`.

### Cenário C — Múltiplos itens (pizza/lanche + bebida) em handoff assistido e cópia da lista

1. Selecionar **2 ou mais itens** (ex.: `1x 15. Marguerita (Grande, meio a meio com Calabresa, borda Catupiry)` + `1x Refrigerante 2L`).
2. Clicar em **Avançar** → **Finalizar pelo iFood**.
3. Conferir:
   - Modo `assisted_handoff` com `singleItemDirect: false`;
   - Aviso explícito e honesto: *“O iFood não preenche o carrinho por link: adicione os itens no app usando os atalhos ou a lista copiada.”*;
   - Lista preservando quantidades, tamanhos, meio a meio, extras/adicionais e subtotal;
   - Atalho individual `?prato={dishId}` (`target="_blank" rel="noopener noreferrer"`) apenas nos itens mapeados;
   - Botão **“Copiar lista do pedido”** funciona quando `navigator.clipboard.writeText` está disponível;
   - Quando o clipboard falha/não existe, aparece `<textarea readonly>` focado e selecionável para cópia manual;
   - Botão **“Voltar para sua seleção”** preserva todas as quantidades, tamanhos e adicionais escolhidos;
   - Navegação completa por teclado (`Tab`, `Enter`, `Escape`) e áreas de toque `>= 44×44px` no celular (375 px).
4. Repetir o mesmo cenário na 99Food (quando habilitada): modo `assisted_handoff`, aviso honesto e disparo de `integration_checkout_food99`.

### Cenário D — Desativação e retorno imediato ao WhatsApp (zero dados pessoais)

1. No painel, desmarcar **“Ativar redirecionamento no botão Avançar”**, salvar e publicar.
2. Conferir:
   - `draft.deliveryPlatforms.ifood` volta a ser string HTTPS pura (retrocompatibilidade do Contrato B);
   - O botão **Avançar** na vitrine pública volta imediatamente a enviar somente pelo WhatsApp, sem exibir opções de handoff;
   - Os links informativos em *“Também estamos no”* permanecem intactos enquanto a URL estiver configurada.
3. Caso alguma credencial OAuth tenha sido conectada no piloto, acionar **Desconectar** e conferir:
   - Credencial apagada de `private.site_integration_credentials`;
   - Nenhum dado pessoal (nome, telefone, endereço ou itens comprados) foi gravado em `integration_checkout_*`, `private.site_integration_sync_logs` ou `public.audit_logs`.

## 4. Matriz de registro: verificado localmente (mocks) vs. pendente real

| Critério / Cenário | Verificado localmente (mocks) | Evidência local prevista | Pendente de parceiro / loja piloto real |
| --- | --- | --- | --- |
| Importação assistida JSON/CSV sem OAuth + validação anti-XSS | Aprovado localmente | `test/assisted-import-panel.test.mjs` | Teste guiado com planilha real da Forno de Minas e pessoa lojista |
| Diff `Anterior → Novo`, conflito protegido, `Cancelar` e `Aplicar ao rascunho` sem publicar | Aprovado localmente | `test/assisted-import-panel.test.mjs` | Confirmar usabilidade em celular real (375 px) com a equipe da loja |
| Pedido 1 item mapeado (`?prato={dishId}`) e fallback HTTPS | Aprovado localmente | `test/checkout-bridge.test.mjs` | Abrir link real em Android e iOS com app iFood instalado e sem app instalado |
| Pedido múltiplos itens (pizza + bebida), preservação ao voltar e `<textarea>` fallback | Aprovado localmente | `test/checkout-bridge.test.mjs` | Confirmar tempo de cópia/cola real dentro do app iFood/99Food |
| Métricas `integration_checkout_ifood` / `integration_checkout_food99` sem itens nem PII | Aprovado localmente | `test/checkout-bridge.test.mjs` + `test/database/site-integrations.test.mjs` | Validar recebimento agregado em staging com Supabase remoto |
| Bloqueio de vazamento privado (`assertNoPrivateLeakage` profundo) | Aprovado localmente | `test/database/site-integrations.test.mjs` + `test/security-rls-csp-audit.test.mjs` + `test/vitrine-json.test.mjs` | Auditoria final no artefato real publicado em staging |
| OAuth oficial iFood (`userCode` / `Catalog API v2.0`) e refresh | Aprovado localmente (mock) | `test/integrations-ifood.test.mjs` | Cadastro CNPJ e aprovação de App Distribuído no iFood Developer Portal |
| OAuth/vínculo oficial 99Food (`app_shop_id`) | Aprovado localmente (mock) | `test/integrations-food99.test.mjs` | Credenciamento `developer-food.99app.com` e `app_shop_id` real da loja |
| Desativação imediata e retorno ao WhatsApp | Aprovado localmente | `test/checkout-bridge.test.mjs` + `test/delivery.test.mjs` | Simulação cronometrada em staging com a loja piloto |
| Peso estático da vitrine `< 100 KB` e orçamento gzip | Aprovado localmente (`101.316 B`) | `test/e2e-full-journey.test.mjs` + `test/storefront-budget.test.mjs` | Medir Web Vitals em rede móvel 4G após deploy em staging |

## 5. Critérios de sucesso e parada do piloto real

**Avançar para segunda loja piloto quando:**
- [ ] Todos os 4 cenários (A, B, C e D) concluídos em staging/piloto sem erro crítico;
- [ ] O lojista conseguir importar e revisar o diff sem intervenção técnica;
- [ ] Zero registros de dados pessoais encontrados em logs, métricas ou snapshot público;
- [ ] Retorno ao WhatsApp testado e confirmado em menos de 1 minuto.

**Interromper imediatamente (kill-switch) se:**
- Qualquer item divergente de preço/nome chegar à vitrine publicada sem aprovação manual;
- Algum link redirecionar para domínio externo não oficial ou HTTP inseguro;
- Houver qualquer erro que impeça concluir pedido pelo WhatsApp;
- Suspeita de exposição de credencial ou dado pessoal em resposta, log ou artefato público.

## 6. Diário de execução (preencher durante o piloto real)

| Data | Ambiente | Responsável | Cenário | Resultado | Observações / Link de evidência |
| --- | --- | --- | --- | --- | --- |
| `____-__-__` | Staging | `________________` | A — Importação assistida | `Pendente` | `________________________` |
| `____-__-__` | Staging | `________________` | B — 1 item `?prato=` | `Pendente` | `________________________` |
| `____-__-__` | Staging | `________________` | C — Múltiplos itens | `Pendente` | `________________________` |
| `____-__-__` | Staging | `________________` | D — Desativação / WhatsApp | `Pendente` | `________________________` |
