# 024 · Login do Coletivo no painel

Como titular de uma conta do Coletivo, quero entrar na Vitrine pelo gateway, aceitar os dados compartilhados e reencontrar as vitrines que administro. O acesso Google continua disponível.

## Aceite
- O Worker habilita a opção somente com COLETIVO_SSO_ENABLED=true e configuração pública válida. Um painel sem o provedor mantém o login anterior.
- O navegador só inicia o provedor custom:coletivo pelo Supabase da Vitrine. Não recebe o segredo OAuth nem usa o e-mail para escolher um proprietário.
- A sessão passa por POST /api/auth/session e pela verificação do Worker. O banco usa o UUID local e as associações originais. A resposta do gateway nunca substitui uma sessão local.
- Recusa, erro, tentativa repetida ou desistência deixam nova tentativa e Google disponíveis. Nada privado chega à página pública de uma loja.
- O modo produção requer cadastro do provedor, teste com dois usuários reais autorizados e reversão por flag.
