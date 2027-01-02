# Origem dos ativos

- brand/dot-trail.js: adaptado do script oficial
  https://brandbook.inspira.dev.br/assets/js/dot-trail.js?v=2 em 2026-11-07.
  Grade de 22 px, nós quadrados e conexões ortogonais, duração de 700 ms.
  Menta/multiply no claro; lima/screen no escuro. Sem efeito para toque/caneta
  ou movimento reduzido; limpa ao perder foco/visibilidade e limita DPR a 2.
  Sem requests externos, captura de cliques, armazenamento ou telemetria.

- brand/vitrine-animated-inverse.svg: versão para tema escuro, mesma animação
  e movimento reduzido; lettering/endosso branco quebrado, V floresta e caixa lima.
  A versão inversa estática segue a mesma regra.

- brand/vitrine.svg, vitrine-animated.svg, vitrine-icon.svg e vitrine-inverse.svg:
  marca própria do produto, opção A aprovada pelo usuário em 2026-11-07.
  Geometria do V e caixa verde-lima do estudo em docs/design/logo-study;
  lettering do estudo Segoe UI Bold convertido em curvas, sem distribuição
  de arquivo de fonte. Exportação reproduzível em scripts/create-vitrine-brand.py
  (Python padrão). Animação CSS local: abertura das lâminas em 700 ms, uma vez;
  estática com movimento reduzido. Nenhum script, imagem raster ou URL remota no SVG.

- brand/apple-touch-icon.png (180×180), icon-192.png (192×192),
  icon-512.png (512×512) e icon-maskable-512.png (512×512, safe-zone 0.86):
  PNGs RGB opacos (sem canal alpha, fundo `#BAFF29` full-bleed e V `#133824`)
  para Tela de Início do iOS e Web App Manifests. Gerados de forma determinística
  por `scripts/create-vitrine-icons.mjs` (Node.js padrão, zero dependências).

- brand/plus.svg e brand/coletivo-inspira.svg: vetores oficiais em
  https://brandbook.inspira.dev.br/assets/logo/, fornecidos como identidade pelo usuário.
- brand/inspira-orb.js: cópia sem alteração de
  https://brandbook.inspira.dev.br/assets/js/inspira-orb.js?v=4 em 2026-11-07.
  Inspecionada: sem requisições externas; link aponta ao hub oficial.
- fonts/syne.ttf: Google Fonts, Syne variável, distribuição original com OFL em syne-OFL.txt.
- fonts/dm-sans.ttf: Google Fonts, DM Sans variável, distribuição original com OFL em dm-sans-OFL.txt.
- pizza-demo.webp: foto gerada pelo ImageGen em 2026-11-07 para negócio fictício;
  conversão WebP de 1200×800. Prompt exato no sidecar pizza-demo.webp.json.
- pizza-demo-hero.webp: pizza-demo.webp passada pelo mesmo caminho do painel
  para a foto do hero (lado maior de 800 px, WebP qualidade 0,82, 97,5 KB).
  Usada na vitrine de exemplo com foto no hero (issue 131); detalhes no sidecar.
- atelie-exemplo-hero.webp: foto gerada pelo ImageGen em 2026-11-15 para um ateliê
  fictício (pessoa fictícia), 800×1000, WebP de 53 KB. Foto do hero da vitrine de
  exemplo do modelo "Serviços e produtos" (issue 136); prompt no sidecar.
- forno-de-minas-logo.webp: logo da Pizzaria Forno de Minas, recortada de uma foto do
  cardápio impresso tirada na pizzaria em 2026-11-28, com o fundo preto uniformizado;
  378×160, WebP de 12 KB. Usada só na vitrine `/forno-de-minas`, demonstração montada
  para a própria pizzaria; a marca é dela.
- highlight-icons.mjs: ícones de traço 24×24 desenhados para o módulo Destaques
  (lista fechada), sem arquivo externo nem fonte de ícones.

Não há screenshots de clientes, fotos de clientes ou logo gerado por IA no site.
As pequenas prévias de portfólio/serviços são interfaces ilustrativas em HTML/CSS.

## Registro da revisão — 2026-11-07

Capturas dos dez sites indicados pelo usuário, navegados e autorizados como
exemplos reais nesta revisão. Arquivos JPEG em assets/showcase, sem carregamento
remoto ou incorporação por iframe. Reproduzem a página na data da captura e
podem ficar desatualizados; abrir o link para ver a versão atual.
