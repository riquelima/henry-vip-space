/* conta do usuário */
(() => {
  'use strict';
  const { $, $$, icon, api, dateBR, toast, me, requireUser, initNav, enablePush, initial, logout } = HV;

  initNav('conta');
  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let isPixAccount = false;
  let subTimer = null;

  function startContaCountdown(expiresAt) {
    const el = $('#subCountdownText');
    if (!el || !expiresAt) return;
    const end = new Date(expiresAt).getTime();
    const pad = (n) => String(n).padStart(2, '0');
    const tick = () => {
      const left = end - Date.now();
      if (left <= 0) {
        location.reload();
        return;
      }
      const d = Math.floor(left / 86400_000);
      const h = Math.floor((left % 86400_000) / 3600_000);
      const m = Math.floor((left % 3600_000) / 60_000);
      const s = Math.floor((left % 60_000) / 1000);
      el.textContent = d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
    };
    tick();
    if (subTimer) clearInterval(subTimer);
    subTimer = setInterval(tick, 1000);
  }

  function fill(data) {
    const user = data.user;
    isPixAccount = String(user.email || '').endsWith('@acesso.henryvip.space');
    $('#avatar').textContent = initial(user.name);
    $('#userName').textContent = user.name;
    $('#userEmail').textContent = user.email;
    if (isPixAccount) {
      const label = document.querySelector('label[for="current"]');
      if (label) label.textContent = 'Criar minha senha';
      $('#current').closest('.field')?.classList.add('hidden');
    }
    $('#name').value = user.name || '';
    $('#phone').value = user.phone || '';
    $('#emailView').value = user.email || '';
    {
      const banner = $('#pushBanner');
      const pushOn = data.hasPush || (window.Notification && Notification.permission !== 'default');
      if (banner) banner.classList.toggle('hidden', pushOn);
    }

    const badge = $('#subBadge');
    const subBody = $('#subBody');
    if (data.isVip) {
      badge.className = 'badge green';
      badge.textContent = 'Ativo';
      subBody.innerHTML = data.subscription
        ? `<div class="kv" style="padding-top:0"><span>Plano</span><strong>${data.subscription.plan?.name || 'VIP'}</strong></div>
           <div class="kv"><span>Válido até</span><strong>${dateBR(data.subscription.expiresAt)}</strong></div>
           <div class="kv"><span>Termina em</span><strong id="subCountdownText">—</strong></div>
           <a class="btn sm ghost block" href="/vip" style="margin-top:14px">Entrar no VIP</a>`
        : `<p class="small muted">Acesso VIP liberado.</p><a class="btn sm block" href="/vip" style="margin-top:12px">Entrar no VIP</a>`;
      if (data.subscription?.expiresAt) startContaCountdown(data.subscription.expiresAt);
    } else if (data.lastSubscription?.expired) {
      badge.className = 'badge red';
      badge.textContent = 'Expirado';
      subBody.innerHTML = `<p class="small muted">Teu acesso expirou em ${dateBR(data.lastSubscription.expiresAt)}. Renova com Pix na tela do VIP — tua conta continua a mesma.</p>
        <a class="btn sm block" href="/vip" style="margin-top:14px">Renovar com Pix</a>`;
    } else {
      badge.className = 'badge muted';
      badge.textContent = 'Sem assinatura';
      subBody.innerHTML = `<p class="small muted">Você ainda não é VIP. Assine para ver todo o conteúdo e falar comigo.</p>
        <a class="btn sm block" href="/assinar" style="margin-top:14px">Escolher plano</a>`;
    }
  }

  async function start() {
    const data = await requireUser('/conta');
    if (!data) return;
    fill(data);
  }

  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/account', { method: 'PUT', body: { name: $('#name').value, phone: $('#phone').value } });
      toast('Dados salvos.', 'ok');
      const data = await me(true);
      fill(data);
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  $('#passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = $('#current').value;
    const next = $('#next').value;
    if (next.length < 8) return toast('A nova senha precisa ter 8 caracteres ou mais.', 'error');
    try {
      if (isPixAccount) {
        await api('/api/account/password/set', { method: 'POST', body: { next } });
        toast('Senha criada. Agora você também pode entrar com e-mail e senha.', 'ok');
      } else {
        await api('/api/account/password', { method: 'POST', body: { current, next } });
        toast('Senha alterada.', 'ok');
      }
      $('#current').value = '';
      $('#next').value = '';
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  $('#pushBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Ativando…';
    try {
      await enablePush();
      $('#pushBanner').classList.add('hidden');
      toast('Notificações ativadas.', 'ok');
    } catch (error) {
      toast(error.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Ativar';
    }
  });

  start().catch((error) => {
    if (error.status === 401) location.href = '/entrar?next=/conta';
    else toast(error.message, 'error');
  });
})();
