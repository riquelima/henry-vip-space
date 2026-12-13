---
name: "Henry VIP Space — System Architecture"
description: "Especificação completa de arquitetura, fluxos de usuário, regras de negócio, navegação e integração com o Design System do projeto Henry VIP Space."
lang: "pt-BR"
---

# Henry VIP Space — SYSTEM.md

## 1. Visão Geral do Sistema

Henry VIP Space é uma plataforma web mobile-first (390px) de assinatura de conteúdo adulto próprio (fotos e vídeos sensuais exclusivos + chat direto 1-para-1), inspirada no modelo Privacy / OnlyFans, com foco em conversão instantânea sem cadastro prévio e liberação automática via Pix (Efí).

- **Idioma obrigatório:** Português do Brasil (pt-BR) em 100% da interface, mensagens de estado, acessibilidade e feedback.
- **Público:** Maiores de 18 anos (18+).
- **Modelo de acesso:** Sem fricção de cadastro inicial — o usuário escolhe o plano, gera o Pix e tem sua conta VIP criada automaticamente após a confirmação do pagamento.

## 2. Mapa de Telas & Fluxo Principal

### Telas Construídas no Projeto

#### 01 · Portão 18+ (`screens/portao-18/Portao18.html`)

- Modal em vidro fosco sobre prévia desfocada do palco principal.
- Validação obrigatória de maioridade (Sim, tenho 18+ / Não, sair).
- Feedback de estado imediato antes de liberar a navegação para a Home.

#### 02 · Home · Palco Viral (`screens/home-palco-viral/HomePalcoViral.html`)

- Cabeçalho com logo exclusiva (Play + Coração/Fechadura + Brilho Diamante) e acesso rápido **Já sou VIP**.
- Título editorial em linha única: **Entre no meu Espaço VIP**.
- Palco viral interativo em proporção 3:4 com barra de progresso em 3 etapas, prévias laterais em profundidade e controles minimalistas (chevron_left / chevron_right).
- CTA principal fixo no rodapé: **Entrar no Espaço VIP · R$ 34,90** com aviso de liberação imediata via Pix.

#### 06 · Assinar (`screens/assinar/Assinar.html`)

- Cabeçalho contextual com botão Voltar.
- Seletor de planos em grupo radiogroup com atualização dinâmica do CTA:
  - VIP Mensal: R$ 34,90 (30 dias)
  - VIP Trimestral: R$ 99,90 (90 dias · selo MAIS ESCOLHIDO · selecionado por padrão)
  - VIP Anual: R$ 299,90 (365 dias · selo MELHOR VALOR)
- Checkbox obrigatório de confirmação 18 anos ou mais.
- Botão **Gerar Pix · R$ ...** + resumo de benefícios (Todos os vídeos e fotos, Chat direto com Henry).

#### 07 · Pix Checkout (`screens/pix-checkout/PixCheckout.html`)

- Cabeçalho com **Alterar plano** e badge de contagem regressiva (Expira em 14:58).
- Cartão luminoso com QR Code Pix Efí de alto contraste.
- Bloco Pix Copia e Cola com código truncado em fonte monoespaçada e botão **Copiar código Pix** com feedback instantâneo.
- Cartão de código de acesso (txid, ex.: `HVFRO326G9HUZSE5WRXP`) e status em tempo real (Aguardando Pix).

#### 08 · Espaço VIP (`screens/espaco-vip/EspacoVip.html`)

- Shell completo de assinante com cabeçalho da marca e sino de notificações (com indicador ativo).
- Cartão de destaque da assinatura (Assinante VIP · VIP Mensal ativo até 12/01/2027 · Ver minha assinatura).
- Banner de opt-in para notificações push (Não perde nada / Ativar).
- Grade editorial de mídia em 2 colunas com badges de tipo/duração (Fotos · 12, Vídeo · 04:18, etc.) e indicador de play em vídeos.
- Barra de navegação inferior fixa (Início, VIP, Chat, Conta).

#### 10 · Chat com Henry (`screens/chat-henry/ChatHenry.html`)

- Cabeçalho contextual com botão Voltar, avatar do Henry, status **online agora** e atalho para o Espaço VIP.
- Thread de mensagens em tempo real com balões diferenciados (recebidas em vidro fosco escuro, enviadas em gradiente ametista/rosa-magenta) e horários em Spline Sans Mono.
- Compositor flutuante (Escreve pra mim...) com envio funcional em tela.

## 3. Arquitetura de Navegação & App Shell

### Fluxo de Entrada / Checkout (Telas 01, 02, 06, 07)

- Layout focado de coluna única sem barra de navegação inferior para maximizar conversão e evitar distrações.
- Cabeçalho contextual com ação de retorno (Voltar / Alterar plano) ou acesso de retorno (Já sou VIP).
- Área Logada / Assinante (Telas 08, 10 e futuras telas de conta/mídia):

### Barra inferior fixa (grid-cols-4, altura ~72px)

- **Início** -> Home / Palco Viral
- **VIP** -> Feed exclusivo (Espaço VIP, estado ativo com barra superior ametista)
- **Chat** -> Conversa direta com Henry (com ponto rosa-magenta de não lidas)
- **Conta** -> Detalhes da assinatura, renovação e preferências

## 4. Regras de Negócio & Estados

### Verificação 18+

Obrigatória na entrada (Portão 18+) e reforçada antes da emissão do Pix (Assinar).

### Pagamento Pix Efí

- Pagamento único por período contratado (sem renovação automática surpresa / sem fidelidade).
- Código Pix válido por **15 minutos** (Expira em 14:58).
- O txid funciona como chave de rastreamento e liberação automática da conta VIP.

### Notificações & Engajamento

- Banner de ativação de push dentro do Espaço VIP para avisar sobre novos ensaios e vídeos.
- Indicador de presença **online agora** e ponto de mensagem não lida no Chat.

## 5. Integração com o Design System (DESIGN.md)

Toda a interface consome diretamente os tokens definidos em DESIGN.md e compilados em tailwind.config.js, além dos componentes canônicos em components/:

- **Estética:** Velvet Obsidian & Luminous Amethyst (dark mode profundo `#151122`, camadas em vidro fosco backdrop-blur, brilhos radiais sutis e bordas rim-light em outline-variant).
- **Hierarquia Cromática:**
  - **Ametista** (primary / primary-container): CTAs principais, foco e estado ativo.
  - **Rosa-Magenta** (secondary / secondary-container): Destaques sensuais, badges de vídeo e notificações.
  - **Ouro Champagne** (tertiary): Exclusivo para selos VIP (Mais escolhido, coroas, status premium).
  - **Esmeralda** (success): Confirmação de Pix e status online.
- **Tipografia:**
  - **Playfair Display** para títulos editoriais (display e headline).
  - **Poppins** para interface, planos, botões e mensagens (title, body, label).
  - **Spline Sans Mono** para txid, códigos Pix, preços (tabular-nums) e horários.
- **Componentes Reutilizáveis (components/):**
  - `badge.html` (badge-numeric, badge-dot)
  - `button.html` (button-primary, button-icon, button-with-icon)
  - `card.html` (card-elevated, card-action, card-interactive, card-interactive-2)
  - `input-field.html` (input-field-text, input-field-icon)

## 6. Próximos Módulos Previstos (Roadmap do PDF)

- **Login Já sou VIP:** Acesso rápido via código txid ou e-mail/token para assinantes ativos.
- **Visualizador de Mídia (Fotos & Vídeo):** Galeria em tela cheia com proteção contra captura e troca de faixas.
- **Minha Assinatura & Conta:** Histórico de pagamentos Pix, validade do plano, renovação e gerenciamento de notificações.

---

Veja também a pasta `prototipos/` para recriar todo o design baseado no protótipo. A integração com o Efí Bank continua.

## 7. Importação de conteúdo do Privacy (descoberta via Chrome logado)

Perfil do criador (`henripauzudo`): **150 postagens · 176 vídeos · 1 foto** (contadores exibidos no perfil).

Endpoints reais capturados no browser logado do criador (sessão dele):

- **Timeline paginada:** `GET https://service.privacy.com.br/timelinequeries/profile/{offset}/10/henripauzudo` → `{ items: [10 posts] }`
  - Post: `postId, description (legenda), publishedDate, mediaCount, isUnlocked, price, medias[]…`
  - Mídia: `mediaId, type (video/photo), url, thumbUrl, time (duração), width, height (1080×1920), maxResolution, isLocked, drmMediaId`
- **Destaques:** `GET /timelinequeries/highlights/0/15/henripauzudo`
- **Token de vídeo:** `POST https://service.privacy.com.br/mediavideotoken/generate` → playback HLS em `https://video.privacy.com.br/<hash>/hls/<mediaId>-<ts>--henripauzudo.m3u8` (variante 720p `…_Ott_Hls_Ts_Avc_Aac_720p_1.8Mbps_qvbr.m3u8`)
- **Thumbs/fotos:** `https://image.privacy.com.br/w1080/<base64 bucket+key>` (buckets `serverlessvideohandlerprivacy-destination-*` p/ thumbs de vídeo, `serverlessimagehandler*` p/ fotos)
- **Auth:** Bearer JWT em memória da SPA (capturável via hook de `fetch`/`XHR` na página logada; fetch manual sem o header é bloqueado por CORS). Receita antiga de login na pasta `Drael.sh/Privacy` (`POST /auth/login` + cookie `device_token`).

Plano do importador: paginar a timeline com a sessão → para cada mídia, baixar (`url` direta ou HLS remontado via ffmpeg) → subir pro **R2** → criar no Henry VIP (públicos no palco da home, bloqueados só no feed VIP, legenda do post como título). As URLs do Privacy são assinadas e expiram — por isso o download + re-hospedagem, nunca hotlink.
