# Entrar com Coletivo Inspira

O painel usa exclusivamente o Coletivo Inspira. O Google está disponível dentro do Coletivo. COLETIVO_SSO_ENABLED habilita o botão e COLETIVO_REQUIRED exige o vínculo custom:coletivo nos provedores assinados pelo Supabase. O vínculo permite preservar contas que têm o Google como provedor original.

## Homologar

1. Solicite ao operador do Coletivo a URL de autorização, token e UserInfo, o identificador vitrine-portal e o segredo gerado para este cliente. O gateway precisa estar publicado via HTTPS.
2. No Auth da Vitrine, crie o [provedor OAuth2 personalizado](https://supabase.com/docs/guides/auth/custom-oauth-providers) `custom:coletivo` com PKCE ativo, profile e email. Mantenha a exigência de e-mail verificado. Configure o segredo apenas no provedor. Informe a URL de retorno do Supabase ao operador do gateway para cadastro exato.
3. Confira em Auth a raiz do painel como destino de retorno, com barra final. Em produção é `https://painel.inspira.dev.br/`. O callback do Google já existente permanece separado. No Worker de homologação defina `COLETIVO_SSO_ENABLED=true` e confira PORTAL_ORIGIN e as chaves públicas do ambiente. Não coloque dados de usuário ou segredos na resposta de configuração.
4. Verifique a oferta de um único botão do Coletivo, a recusa e nova tentativa, o consentimento, um código repetido e a saída. Compare o UUID local antes e depois com uma conta Google existente. Faça um teste com outro usuário sem autorização para a mesma loja. Se houver perfil duplicado ou divergência, interrompa a ativação e confira as identidades no Auth.
5. Para reverter, restaure a versão anterior com os dois botões e sem COLETIVO_REQUIRED antes de desativar o provedor.

O Coletivo informa identidade verificada. O provedor local controla a vinculação. O Worker verifica o JWT local e estabelece o cookie de sessão. Acesso às vitrines e papéis continuam sujeitos às associações existentes e RLS. Não promova ninguém pelo e-mail ou pelo vínculo com o Coletivo.

## Atualização do adaptador

O módulo web/portal/auth-adapter.portal.mjs é o build ESM de navegador de @coletivo/auth-adapter, sem dependência em tempo de execução de um registro privado. Gere-o no repositório do kit com npm ci e npm run build. Copie o arquivo homônimo de packages/auth-adapter/dist e revise a diferença. Não acrescente chaves, SDK externo ou código de servidor ao arquivo. Valide com `node --test test/coletivo-login.test.mjs test/portal-api-contract.test.mjs`, `npm run build` e `npm test -- --test-concurrency=1`. Os testes locais usam contas fictícias.
