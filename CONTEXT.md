# Vitrine Inspira

Portal no qual pessoas administram suas vitrines e visitantes consultam sites publicados.

## Linguagem

**Site de divulgação**: Site público que apresenta a Vitrine Inspira e explica o produto; não é a vitrine de um negócio.

**Painel**: Área autenticada do portal onde as pessoas administram suas vitrines.

**Portal**: Ambiente central onde uma pessoa acessa e administra suas vitrines.
_Evitar_: vitrine para designar o ambiente administrativo.

**Vitrine**: Site individual de um negócio, criado a partir de um modelo.
_Evitar_: conta, portal.

**Proprietário**: Pessoa responsável por uma vitrine. Uma mesma pessoa pode ser proprietária de várias vitrines.

**Equipe da vitrine**: Conjunto de pessoas autorizadas a administrar uma vitrine específica. Participar de uma equipe não concede acesso às demais vitrines do proprietário.

**Membro**: Pessoa com acesso concedido a uma vitrine, sem assumir sua propriedade.

**Modelo**: Estrutura reutilizável que define as possibilidades de uma vitrine, como cardápio de pizzaria.
_Evitar_: negócio para designar o modelo.

**Rascunho**: Conteúdo de uma vitrine ainda não publicado.

**Publicação**: Versão do conteúdo disponibilizada aos visitantes.

**Item ativo**: Item do cardápio selecionado para aparecer na próxima publicação.

**Cota de apoio**: Parte igual de uma meta (equipamento, projeto ou lote de compra coletiva) reservada pelo visitante pelo WhatsApp. Toda cota garante o mesmo benefício declarado, sem sorteio, prêmio ou retorno financeiro; o pagamento é combinado direto com o proprietário. Ver `specs/014-cotas/research.md`.
_Evitar_: rifa, sorteio, bilhete, número da sorte.

**Plano**: Conjunto de limites (vitrines, itens ativos por vitrine, blocos de itens) e recursos com preço mensal fixo: Gratuito/Social, Essencial, Profissional ou Equipe/Multi-Vitrine. A tabela única fica em `content/plans.json` (ADR 0013); nenhum plano passa de 100 itens ativos por vitrine.
_Evitar_: pacote, plano ilimitado.

**Assinatura**: Contratação periódica de um plano pela organização cliente, uma por cliente, com situação (pendente, ativa, em atraso, em tolerância, suspensa ou cancelada). Só muda com pagamento confirmado pelo operador de pagamento ou por ação auditada de um Operador Inspira; não equivale à compra de um domínio.

**Recurso do plano**: Capacidade paga liberada pelo plano e verificada no servidor, como domínio próprio, `vitrine.json` ou webhook de pré-orçamento. Sem o plano, a vitrine continua no ar com os recursos do Gratuito.

**Tolerância**: Prazo de 7 dias depois do vencimento em que a assinatura não paga mantém os recursos do plano. Ao fim dele, só os recursos pagos são suspensos; a vitrine volta ao endereço básico e nada é apagado.
_Evitar_: carência, bloqueio da vitrine.

**Vínculo de domínio**: Associação de um endereço verificado à vitrine, sem transferência de propriedade do domínio.

**Customização**: Alteração específica de apresentação ou funcionalidade contratada com escopo próprio.

**Case**: Exemplo autorizado de um trabalho realizado, publicado no portfólio da Inspira.

**Mila**: Assistente da equipe Vitrine Inspira no WhatsApp. É uma pessoa, não um robô (ADR 0012). Faz a triagem de orçamentos e repassa ao dono os pedidos das vitrines com "Receber pedidos pela Mila" ligado.

**Código da vitrine**: Identificador público `#VI-XXXXXX-XXXX`, derivado do slug, que abre cada pedido enviado à Mila e permite localizar a vitrine sem expor o número do dono.

**Operador Inspira**: Pessoa da equipe responsável por portfólio, atendimento, CMS institucional e benefícios comerciais; não se confunde com proprietário de vitrine.

**Operador de captação**: Operador Inspira que só cria demonstrações e convites de dono (`growth_operator`); não vê cobrança, CMS institucional nem vitrines com dono. Proposto na spec `018-convite-demonstracao`.

**Demonstração**: Vitrine sem dono montada por um Operador Inspira com o conteúdo público de um negócio, só em rascunho, nunca publicada antes do aceite e apagada em 30 dias (prorrogável até 90) se ninguém aceitar.
_Evitar_: vitrine temporária publicada, teste grátis.

**Convite**: Link de uso único e com prazo que dá a quem o aceita a propriedade de uma demonstração ou um papel na equipe de uma vitrine. O convite de dono abre uma prévia fora dos buscadores, sem login. O convite de equipe está implementado (spec `020-portal-forms-ux`); o de dono continua proposto na 018.

**Cortesia**: Concessão sem cobrança do plano Profissional por 90 dias, dada no aceite de uma demonstração, no máximo uma por conta. Não é assinatura; ao fim, a vitrine volta ao Gratuito sem perder nada.
_Evitar_: trial, período de teste.

**Início**: Tela de entrada do painel, no modelo do Google Forms: "Começar nova vitrine" (modelos) e "Vitrines recentes" (grade com busca). Substitui o Painel Inicial e Minhas Vitrines (spec `020-portal-forms-ux`).

**Abas da vitrine**: Itens (categorias como seções e cartões de item), Pedidos (Insights e Leilões só daquela vitrine) e Configurações (ajustes organizados em tópicos horizontais, incluindo Acesso com publicação, link e equipe).

**Paleta da vitrine**: Uma das 8 combinações de cores com contraste AA escolhidas em Personalizar e guardadas em `structure.theme.palette`; a cor de destaque própria (`accentColor`), quando existe, vale por cima da paleta.

**Funcionário**: Nome no painel do papel `editor` da equipe da vitrine: edita itens, blocos, fotos e rascunho, mas não publica nem mexe em configurações, equipe ou cobrança. Os outros papéis aparecem como Administrador (`admin`) e Somente leitura (`viewer`).

**Patrocinador**: Pessoa ou entidade que financia o plano Gratuito/Social por cota negociada fora do sistema. No painel tem só a tela Impacto, atribuída por um Operador Inspira; não abre vitrines, rascunhos nem a administração.

**Dono da plataforma**: A única conta com todo o acesso à administração (papel `platform_owner`), inclusive dar e retirar o papel de Administrador. É definida fora do painel, no SQL Editor (spec `022-administracao-hierarquia`).

**Administrador da plataforma**: Operador Inspira (papel `platform_admin`) que opera usuários, processos, licenças, cupons, limites, CMS e modelos, mas não mexe em outros administradores nem no Dono. Não confundir com o Administrador da equipe de uma vitrine (`admin` em `site_memberships`).

**Gestor de licenças**: Operador Inspira (papel `license_manager`) que só concede e retira licenças, cria cupons e ajusta limites por vitrine; vê a lista de usuários só para achar a vitrine.

**Licença**: Concessão sem cobrança de um plano pago por um período, ligada à organização cliente e separada da assinatura. A origem é manual (dada por quem gere licenças), cupom ou cortesia. Vale o maior plano entre a assinatura válida e as licenças vigentes.
_Evitar_: assinatura grátis.

**Cupom**: Código criado pela administração que, resgatado pela proprietária em "Plano e cobrança", gera uma licença do plano e do número de meses do cupom. Um resgate por organização; o relatório soma o valor (preço mensal do plano × meses).
_Evitar_: desconto (o cupom não muda preço de assinatura).

**Limites da vitrine**: Número de itens ativos e de blocos de itens ajustado para uma vitrine por quem gere licenças, por cima do plano.

**Impacto**: Tela somente leitura do patrocinador com o número de vitrines sociais ativas (plano Gratuito/Social, não arquivadas) e suas visitas e cliques para enviar no WhatsApp somados por mês e por cidade, sem nome de negócio nem itens. Cidade com menos de 5 vitrines entra em "Outras cidades".

**Organização cliente (Inquilino / Tenant)**: Agrupador comercial de um cliente que pode possuir uma ou mais vitrines sob cotas controladas, mantendo o isolamento de acesso por vitrine.

**Módulo**: Bloco funcional reutilizável de uma vitrine (ex.: topo/hero, grade de catálogo, agendamento, depoimentos, FAQ, horários/localização, componente em sandbox).

**Seção**: Instância ordenada e configurada de um módulo dentro de uma página da vitrine.

**Prévia autenticada**: Visualização temporária e assinada (`noindex`) de um rascunho antes da publicação pública.

**Reversão (Rollback)**: Restauração imediata de uma das últimas versões publicadas da vitrine sem necessidade de novo deploy.

**CMS Institucional**: Área exclusiva dos Operadores Inspira no portal para atualizar banners, textos, seções, modelos e cases da página principal da plataforma sem alterar código.

**Sandbox de extensão**: Contêiner isolado em origem opaca (`<iframe sandbox="allow-scripts">` sem `allow-same-origin`) onde componentes personalizados em HTML/CSS/JS ou de repositórios externos executam sem acesso a cookies ou dados de outros clientes.

**Curtida**: Marcação anônima de um visitante em um item da vitrine publicada, contada no servidor uma vez por visitante e item; o visitante é lembrado só por um cookie funcional, sem login, IP ou dados pessoais.

**Página por cidade**: Página pública (`/por-cidade`) que reúne os itens de lance, doação e troca das vitrines publicadas que autorizaram aparecer na sua cidade; mostra só dados públicos da vitrine e dos itens, e o contato acontece na vitrine.

**Localidade da vitrine**: Cidade e UF informadas pelo proprietário em Ajustes, com autorização explícita para a página por cidade; não se confunde com a cidade do perfil pessoal.

**Leilão**: Item de lance com data de encerramento; os lances ficam registrados e o maior lance válido no encerramento vence. Item de lance sem data continua como oferta enviada pelo WhatsApp.

**Lance**: Valor oferecido por um visitante em um leilão, com nome e WhatsApp visíveis só para proprietário e administradores da vitrine.

**Lance desconsiderado**: Lance anulado pela equipe da vitrine com motivo registrado; o próximo maior lance válido passa a valer.

**Regra de Terminologia**: Use sempre o termo "vitrine" (ou "itens da vitrine"), nunca "catálogo" ou "cardápio", para qualquer conteúdo visível ao usuário nas páginas de marketing. Peças do Instagram podem nomear o modelo "Cardápio"; no site a mesma demonstração se chama "Pratos".

**Demonstração de modelo**: Animação ilustrativa de 4 s de um modelo (Pratos/Cardápio, Lanches, Serviços, Portfólio), com negócio e valores fictícios, usada na página Possibilidades e na campanha do Instagram.

**AutoResposta**: Resposta automática enviada uma vez pela Vitrine, pela API oficial da Meta, a quem manda mensagem para o Instagram conectado do negócio, com uma mensagem do proprietário e o endereço público da vitrine. O atendimento continua no Instagram. Não é chatbot, inbox nem campanha. Proposta na spec `019-autoresposta` (ADR 0017).
_Evitar_: robô, bot de atendimento, disparo.

**Conexão de canal**: Vínculo autorizado pelo proprietário entre uma vitrine e uma conta social (hoje só Instagram), com situação Conectada, Reconexão necessária ou Suspensa. Uma conta responde por uma única vitrine.

**Frequência da AutoResposta**: Intervalo mínimo entre duas respostas à mesma pessoa: uma vez por contato, no máximo a cada 24 horas (padrão) ou a cada 7 dias. Só uma mensagem nova da pessoa dispara a resposta.

**Opções do item**: Tamanhos (de 2 a 4, cada um com preço), meio a meio e um adicional de escolha única (como a borda), escolhidos no cartão do item; o preço da unidade muda na hora. Spec `021-pizzaria-delivery`.

**Meio a meio**: Item dividido entre dois sabores que aceitam meio a meio, no mesmo tamanho; vale o preço do sabor mais caro.

**Entregador**: Pessoa cadastrada pela equipe em Configurações > Delivery, com nome e WhatsApp. Fica só no rascunho e nunca é publicada.

**Despachar entrega**: Na aba Pedidos, colar a mensagem do pedido recebida no WhatsApp, escolher o entregador e abrir a conversa dele com endereço, mapa, valor a cobrar e o pedido. Nada é salvo no servidor.

**Endereço com mapa**: Campo de endereço da vitrine com sugestões, "Usar minha localização" e um mapa em que a pessoa arrasta até o pino ficar no ponto da entrega; o ponto vai na mensagem como link do Google Maps. Usa OpenStreetMap pelo Worker, sem chave.

**Plataformas de delivery**: Links da loja do negócio no iFood e no 99Food, mostrados como "Também estamos no". Não há integração com as plataformas.

**Tipo do item**: Forma de negociação definida no título do item na vitrine: item à venda, item de lance, doação, troca ou cotas de apoio (em vitrines de agendamento, serviços com duração).

**Foto da categoria**: Imagem opcional exibida junto ao título de uma categoria no painel e na vitrine publicada; sem imagem, a categoria mostra apenas o título.

**Planilha-modelo**: Planilha CSV de referência por perfil de vitrine (alimentação, produtos, encomendas ou serviços) usada para orientar e validar a importação de itens.
_Evitar_: modelo isolado (que designa o modelo da vitrine).

**Backup de itens (JSON)**: Arquivo JSON exportado pelo painel apenas com as categorias e itens do rascunho para cópia de segurança; não se confunde com o recurso público `vitrine.json` dos planos pagos.
