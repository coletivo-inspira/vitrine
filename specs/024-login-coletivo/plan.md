# Plano de integração

1. Exercitar /api/auth/config, PKCE, recusa e sessão em test/coletivo-login.test.mjs antes de implementar.
2. Expor no Worker somente o sinal de disponibilidade. O portal usa a distribuição local do adaptador, sem CDN, e registra a transação na aba. O estado OAuth entre Supabase Auth e gateway é conferido pelo primeiro.
3. Preservar o fluxo Google, o cookie HttpOnly, a política de conteúdo, o esquema e as regras de associação. O gateway permanece em outro projeto. Confirmar contratos e executar build e suíte serial.
4. Homologar o provedor em ambiente autorizado antes de ativar. Sem alterações em produção, planos pagos ou privilégios nesta entrega.
