/* login + acesso por código do Pix + cadastro (conta manual/admin) */
(() => {
  'use strict';
  const { $, api } = HV;

  const params = new URLSearchParams(location.search);
  const rawNext = params.get('next') || '';
  // Só caminho interno: rejeita "//host" e "/\host" (navegador trata \ como /).
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/\\') ? rawNext : '';

  const switchLink = $('#switchLink');
  if (switchLink && next) switchLink.href += `?next=${encodeURIComponent(next)}`;

  function loading(btn, on, label) {
    if (on) {
      btn.dataset.label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spin"></span> ${label || 'Aguarde...'}`;
    } else {
      btn.disabled = false;
      btn.textContent = btn.dataset.label || 'Continuar';
    }
  }

  function showError(message) {
    const el = $('#formError');
    if (el) el.textContent = message || '';
  }

  const loginForm = $('#loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('');
      const btn = $('#submitBtn');
      const email = $('#email').value.trim();
      const password = $('#password').value;
      if (!email || !password) return showError('Preencha e-mail e senha.');
      loading(btn, true, 'Entrando...');
      try {
        const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
        // Admin cai sempre no painel (a não ser que o destino já seja o painel).
        const isAdmin = data.user && data.user.role === 'admin';
        location.href = isAdmin ? (next.startsWith('/admin') ? next : '/admin') : next || '/vip';
      } catch (error) {
        showError(error.message);
        loading(btn, false);
      }
    });
  }

  const accessForm = $('#accessForm');
  if (accessForm) {
    accessForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#accessError');
      const btn = $('#accessBtn');
      const code = $('#accessCodeInput').value.trim();
      err.textContent = '';
      if (!code) return (err.textContent = 'Digite o código do Pix.');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> Verificando...';
      try {
        await api('/api/auth/access', { method: 'POST', body: { code } });
        location.href = next || '/vip';
      } catch (error) {
        err.textContent = error.message;
        btn.disabled = false;
        btn.textContent = 'Entrar com meu código';
      }
    });
  }

  const registerForm = $('#registerForm');
  if (registerForm) {
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('');
      const btn = $('#submitBtn');
      const name = $('#name').value.trim();
      const email = $('#email').value.trim();
      const phone = $('#phone').value.trim();
      const password = $('#password').value;
      const ageConfirmed = $('#age').checked;
      if (name.length < 2) return showError('Digite seu nome.');
      if (!email) return showError('Digite seu e-mail.');
      if (password.length < 8) return showError('A senha precisa ter pelo menos 8 caracteres.');
      if (!ageConfirmed) return showError('Confirme que você tem 18 anos ou mais.');
      loading(btn, true, 'Criando...');
      try {
        await api('/api/auth/register', {
          method: 'POST',
          body: { name, email, phone, password, ageConfirmed },
        });
        location.href = next || '/assinar';
      } catch (error) {
        showError(error.message);
        loading(btn, false);
      }
    });
  }
})();
