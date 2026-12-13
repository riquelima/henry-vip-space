'use strict';

// Registra a URL de webhook Pix na Efí (FBank) para a chave da conta.
//
//   Preencha EFI_* no .env (EFI_WEBHOOK_URL com https público),
//   depois: npm run efi:setup
//
// A URL deve terminar com ?hmac=<segredo>&ignorar= para a Efí não
// acrescentar "/pix" ao caminho (o servidor aceita os dois formatos).

require('../src/config');
const efi = require('../src/efi');

(async () => {
  const cfg = efi.efiConfigFromEnv();
  if (!efi.isEfiConfigured()) {
    console.error('Faltam credenciais: EFI_CLIENT_ID, EFI_CLIENT_SECRET, certificado e EFI_PIX_KEY no .env.');
    process.exit(1);
  }
  if (!cfg.webhookUrl) {
    console.error('Defina EFI_WEBHOOK_URL no .env (https público, com ?hmac=...&ignorar=).');
    process.exit(1);
  }
  const client = efi.createEfiClient(cfg);
  const result = await client.configWebhook();
  console.log(JSON.stringify(result, null, 2));
})().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
