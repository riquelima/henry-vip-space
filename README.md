# Henry VIP Space

Plataforma solo de conteúdo exclusivo, no estilo OnlyFans/Privacy, feita para celular: prévia pública com galeria 3D, assinatura via Pix, área VIP protegida, chat em tempo real com o Henry e painel de administração para postar mídia, responder mensagens e enviar notificações.

> Todo o conteúdo é do Henry. Não há múltiplos criadores, marketplace ou split de pagamento.

## Stack

- **Node.js 22+** (usa o SQLite nativo `node:sqlite`, sem banco externo)
- **Express 5** + **ws** (WebSocket do chat)
- **Front-end em HTML/CSS/JS puro**, mobile-first, PWA com service worker
- **Font Awesome Free 7.3.1** (`@fortawesome/fontawesome-free`) para todos os ícones — self-hosted em `public/vendor/fontawesome/`, sem CDN
- **SQLite** em `data/henry-vip.db`
- **Arquivos de mídia** em `storage/` (fora da pasta pública)
- **Pix** por BR Code EMV (QR + copia e cola) + webhook de confirmação
- **Notificações push** com VAPID (`web-push`)
- **ffmpeg/ffprobe** para capa automática de vídeo e conversão de formatos não suportados

## Como rodar

```bash
npm install
npm start
```

Abre `http://localhost:3100`.

O `.env` desta instalação usa a porta **3100** porque a porta 3000 já está ocupada por outro projeto nesta máquina. Troque em `PORT=` se quiser.

### Primeiro acesso do administrador

- Painel: `http://localhost:3100/admin`
- E-mail: `login@henryspace.com`
- Senha: definida em `ADMIN_PASSWORD` no `.env` (nunca versionada)

**Troque a senha em `/admin → Ajustes → Segurança` antes de publicar.** O e-mail e a senha iniciais vêm de `ADMIN_EMAIL` / `ADMIN_PASSWORD` no `.env`.

## Fluxo de assinatura (sem cadastro)

1. O visitante escolhe o plano em `/assinar`, confirma 18+ e clica em **Gerar Pix** — sem nome, e-mail ou senha.
2. A cobrança é criada (API Efí/FBank quando configurada; senão, BR Code estático com a chave do painel).
3. O visitante paga no banco. A tela do Pix fica consultando o status a cada 4 segundos.
4. Ao identificar o pagamento (webhook Efí e/ou consulta `GET /v2/cob/:txid`), o servidor **cria a conta sozinho** (nome do pagador quando a Efí informa; e-mail interno `acesso+…@acesso.henryvip.space`), ativa a assinatura, loga o navegador e **redireciona para `/vip`**.
5. A tela de pago mostra o **código de acesso** (o `txid`). Com ele, em **Entrar → “Entrar com meu código”**, o assinante volta à mesma conta em outro aparelho e pode **criar uma senha** em Minha conta → Segurança.
6. Quem já está logado renova na mesma conta (o período soma ao anterior).

## Configurar o Pix

### Modo Efí (FBank) — recomendado

Mesma conta e integração do sistema Diamante (`Clone Martins Premios/lib/efi.mjs` + `efi-deposits.mjs`, portados para `src/efi.js` em CommonJS). Preencha no `.env` (ver `.env.example`):

- `EFI_CLIENT_ID`, `EFI_CLIENT_SECRET`, `EFI_CERT_P12_BASE64` (certificado mTLS), `EFI_PIX_KEY`
- `EFI_ENV=production` (ou `homolog`)
- `EFI_WEBHOOK_URL=https://SEUDOMINIO/api/pix/webhook?hmac=<segredo>&ignorar=`

Depois registre o webhook na Efí e confira o status em **Admin → Ajustes → Pagamento Pix**:

```bash
npm run efi:setup
```

O webhook valida o `hmac`, relê a cobrança na Efí (`GET /v2/cob/:txid`) e só libera com status `CONCLUIDA`/pix presente e valor igual ao do plano. Exige HTTPS público alcançável pela Efí (ou `EFI_WEBHOOK_SKIP_MTLS=1`).

### Modo chave estática (fallback)

Sem as variáveis `EFI_*`, o sistema gera o BR Code localmente com a chave configurada em **Admin → Ajustes → Pagamento Pix** e confirma por webhook genérico (`x-webhook-secret`) ou manualmente em **Assinantes → Pagamentos Pix → Confirmar**. Útil para teste local (a Efí não alcança `localhost`).

## Área VIP e conteúdo

- Assinantes veem tudo em `/vip`.
- Você posta em **Admin → Mídia**: vídeo ou foto, título, descrição, visibilidade (`VIP` ou `Público`).
- Vídeos MP4/WebM entram direto; outros formatos são convertidos para MP4 H.264/AAC. A capa do vídeo é gerada automaticamente (você pode enviar uma capa própria).
- O limite de upload é 320 MB por arquivo.
- Espaço em disco desta máquina: ~4 GB livres. Para muitos vídeos, use um disco externo ou um servidor de produção.

Planos padrão: Mensal R$ 34,90 / Trimestral R$ 99,90 / Anual R$ 299,90. Você edita preço, dias, selo e ativação em **Admin → Ajustes → Planos**.

## Chat em tempo real

- Usuário: `/chat` (bolhas, histórico, indicador de digitação).
- Admin: **Admin → Chat** (lista de conversas, não lidas, online, resposta).
- WebSocket autenticado por cookie de sessão.
- Se o navegador não suportar WebSocket, o envio cai no endpoint REST `POST /api/chat/message`.
- Toda resposta do admin dispara push para o assinante, se ele tiver ativado as notificações.

## Notificações push

O usuário ativa em `/vip` ou `/conta`. Você envia em **Admin → Avisos**, para todos os dispositivos com push, só para assinantes VIP ou para uma pessoa específica.

Requisitos: HTTPS em produção e, no iPhone, o site precisa estar instalado na tela inicial (limitação do iOS). As chaves VAPID são geradas no primeiro boot e ficam no banco.

## Proteção do conteúdo (anti-pirataria)

O que está implementado:

- Arquivos ficam em `storage/`, fora de qualquer pasta pública do servidor.
- Vídeo e imagem só são servidos por URL assinada (HMAC), curta e vinculada ao usuário logado + mídia + expiração.
- O endpoint confere a assinatura, o usuário e a assinatura VIP ativa em cada requisição.
- Sem `download`, `controlsList="nodownload"`, sem picture-in-picture, sem menu de contexto, sem arrastar imagem.
- Marca d'água móvel com o e-mail e o ID do usuário durante a reprodução.
- Reprodução por streaming com suporte a `Range` (não entrega o arquivo de uma vez).
- `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, cache privado/no-store.
- Links vazados param de funcionar quando o token expira ou quando a assinatura acaba.

Limitações honestas: nenhum site consegue impedir 100% gravação de tela por software externo. A combinação marca d'água + links assinados + checagem de assinatura é o padrão da indústria para dificultar repasse e identificar vazamentos. Para endurecer mais adiante: HLS com AES-128 por usuário, DRM (Widevine/FairPlay), limite de dispositivos simultâneos e logs de acesso.

## Deploy

Qualquer VPS Hostinger/Contabo/DigitalOcean com Node 22+, HTTPS e disco persistente:

```bash
# no servidor
git clone <este projeto> henry-vip && cd henry-vip
npm ci --omit=dev
cp .env.example .env   # edite PORT, APP_URL, secrets
npm start
```

- Use HTTPS (Nginx/Caddy como proxy) – obrigatório para push e cookie seguro.
- `NODE_ENV=production` ativa cookie `Secure` e HSTS.
- Faça backup de `data/` e `storage/`.
- Não exponha `storage/` nem `data/` no Nginx.
- Para manter rodando: `pm2 start src/server.js --name henry-vip` ou um serviço systemd.
- Vercel/serverless não serve para este projeto porque ele usa SQLite + disco para os vídeos; use um servidor com disco.

## Variáveis de ambiente (`.env`)

```
PORT=3100
APP_URL=http://localhost:3100
NODE_ENV=development
SESSION_SECRET=<32 bytes hex>
MEDIA_SECRET=<32 bytes hex>
WEBHOOK_SECRET=<segredo do webhook Pix>
ADMIN_EMAIL=login@henryspace.com
ADMIN_PASSWORD=<senha inicial>
ADMIN_NAME=Henry Lima
ADMIN_USER_ID=<id fixo do admin no espelho — mantém a sessão do painel entre instâncias>
```

## Ícones (Font Awesome)

Todos os ícones da interface usam **Font Awesome Free** (FortAwesome/Font-Awesome), servidos localmente — nenhum CDN:

- CSS: `/vendor/fontawesome/css/all.min.css` (carregado em todas as páginas antes de `app.css`)
- Fontes: `/vendor/fontawesome/webfonts/` (`fa-solid-900`, `fa-regular-400`, `fa-brands-400` em woff2)
- Licença: incluída em `public/vendor/fontawesome/LICENSE.txt` (ícones CC BY 4.0, fontes SIL OFL 1.1, código MIT)

Uso no HTML: `<i class="fa-solid fa-house"></i>`, `<i class="fa-solid fa-crown"></i>`, `<i class="fa-brands fa-pix"></i>`.

No JavaScript, `icon(nome)` (`public/assets/common.js`) usa um mapa semântico (`home`, `crown`, `lock`, `chat`, `pix`…) para as classes FA — ex.: `icon('lock')` → `<i class="fa-solid fa-lock">`. O tamanho de cada ícone é controlado por `font-size` no `app.css` (`.nav-item .fa-solid`, `.icon-btn .fa-solid`, `.mc-play .fa-solid` etc.).

Para atualizar: `npm install @fortawesome/fontawesome-free@latest` e recopiar `css/all.min.css` + as três fontes woff2 para `public/vendor/fontawesome/`.

## Estrutura

```
src/
  server.js   Express, páginas, headers de segurança, WebSocket
  api.js      API pública/do assinante (auth, mídia, Pix, chat, push)
  admin.js    API do administrador + upload + webhook Pix
  db.js       schema SQLite e seeds
  auth.js     sessões, senhas, VIP
  pix.js      BR Code EMV, CRC16, cobranças, confirmação e criação de conta
  efi.js      cliente Efí (FBank) Pix — mTLS, OAuth, cobranças e webhook
  media.js    tokens HMAC, streaming, ffmpeg
  push.js     VAPID e envio push
  chat.js     WebSocket do chat
  config.js   env e diretórios
public/       páginas, CSS, JS, PWA
public/vendor/fontawesome/  Font Awesome Free self-hosted (CSS + webfonts)
storage/      mídia e capas (privado)
data/         banco SQLite (privado)
```

## Checklist antes de publicar

- [ ] Trocar a senha do admin.
- [ ] Trocar a chave Pix e conferir nome/cidade.
- [ ] Definir preços e planos.
- [ ] Configurar domínio + HTTPS e `APP_URL`.
- [ ] Preencher `EFI_*` no `.env` e rodar `npm run efi:setup` (ou configurar a chave estática).
- [ ] Postar o primeiro conteúdo e testar uma assinatura de ponta a ponta.
- [ ] Fazer backup de `data/` e `storage/`.
