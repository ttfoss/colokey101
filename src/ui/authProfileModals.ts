import {
  CloudSession,
  CloudSyncClient,
  PlayerProfile,
  formatProviderShortLabel,
  probeProvider,
  saveProviderInput,
} from '../storage';
import { escapeHtml } from './html';

export type AuthModalView = 'choose' | 'login' | 'register' | 'p2p';

const EYE_SVG = `
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
`;

const EYE_OFF_SVG = `
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
`;

function createPasswordField(opts: {
  readonly id: string;
  readonly name: string;
  readonly placeholder: string;
  readonly autocomplete: string;
  readonly inputClassName?: string;
}): {
  readonly wrapper: HTMLDivElement;
  readonly input: HTMLInputElement;
  readonly toggleBtn: HTMLButtonElement;
} {
  const wrapper = document.createElement('div');
  wrapper.className = 'password-field';

  const input = document.createElement('input');
  input.type = 'password';
  input.id = opts.id;
  input.name = opts.name;
  input.className = opts.inputClassName ?? 'settings-text-input';
  input.placeholder = opts.placeholder;
  input.maxLength = 64;
  input.autocomplete = opts.autocomplete as AutoFill;

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'password-field__toggle';
  toggleBtn.tabIndex = -1;
  toggleBtn.setAttribute('aria-label', 'Şifreyi göster');
  toggleBtn.title = 'Şifreyi göster';
  toggleBtn.innerHTML = EYE_SVG;
  toggleBtn.addEventListener('click', () => {
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    toggleBtn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
    toggleBtn.setAttribute(
      'aria-label',
      showing ? 'Şifreyi göster' : 'Şifreyi gizle',
    );
    toggleBtn.title = showing ? 'Şifreyi göster' : 'Şifreyi gizle';
  });

  wrapper.appendChild(input);
  wrapper.appendChild(toggleBtn);
  return { wrapper, input, toggleBtn };
}

export interface RenderAuthModalParams {
  readonly authView: AuthModalView;
  readonly profile: PlayerProfile;
  readonly providerInputDraft: string;
  readonly onProviderDraftChange: (draft: string) => void;
  readonly onSwitchView: (next: AuthModalView) => void;
  readonly onClose: () => void;
  readonly onContinueP2P: (displayName: string) => void;
  readonly onCloudAuthenticated: (session: CloudSession) => void;
}

/**
 * 3 seçenekli ilk giriş / sağlayıcı bağlantısı modalı (Hesap Oluştur / Giriş Yap / P2P Oyna).
 */
export function renderAuthModal(params: RenderAuthModalParams): HTMLElement {
  const {
    authView,
    profile,
    providerInputDraft,
    onProviderDraftChange,
    onSwitchView,
    onClose,
    onContinueP2P,
    onCloudAuthenticated,
  } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  if (profile.nameChosen) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) onClose();
    });
  }

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--confirm modal-card--auth';

  // 1) ANA SEÇİM: Hesap Oluştur / Giriş Yap / P2P Oyna
  if (authView === 'choose') {
    card.innerHTML = `
      <h2 class="modal-confirm__title">colokey101</h2>
      <div class="modal-confirm__desc">
        Nasıl devam etmek istersin?
      </div>
    `;

    const choices = document.createElement('div');
    choices.className = 'auth-choice-list';

    const regChoice = document.createElement('button');
    regChoice.type = 'button';
    regChoice.className = 'btn btn--primary modal-confirm-btn';
    regChoice.textContent = 'Hesap Oluştur';
    regChoice.addEventListener('click', () => onSwitchView('register'));

    const loginChoice = document.createElement('button');
    loginChoice.type = 'button';
    loginChoice.className = 'btn modal-confirm-btn';
    loginChoice.textContent = 'Giriş Yap';
    loginChoice.addEventListener('click', () => onSwitchView('login'));

    const p2pChoice = document.createElement('button');
    p2pChoice.type = 'button';
    p2pChoice.className = 'btn modal-confirm-btn';
    p2pChoice.textContent = 'P2P Oyna';
    p2pChoice.addEventListener('click', () => onSwitchView('p2p'));

    choices.appendChild(regChoice);
    choices.appendChild(loginChoice);
    choices.appendChild(p2pChoice);
    card.appendChild(choices);

    if (profile.nameChosen) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn btn--sm auth-local-btn';
      closeBtn.textContent = 'Kapat';
      closeBtn.addEventListener('click', onClose);
      card.appendChild(closeBtn);
    }

    backdrop.appendChild(card);
    return backdrop;
  }

  // 2) P2P OYNA (HESAPSIZ — YALNIZCA KULLANICI ADI)
  if (authView === 'p2p') {
    card.innerHTML = `
      <h2 class="modal-confirm__title">P2P Oyna</h2>
      <div class="modal-confirm__desc">
        Hesapsız serbest oyun (sıralama yalnızca bulut hesaplarında aktiftir).
      </div>
    `;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'settings-text-input modal-confirm__input';
    input.placeholder = 'Kullanıcı adın (ör. Veli)';
    input.maxLength = 18;
    input.value =
      profile.displayName === 'Sen' || profile.displayName === 'Oyuncu'
        ? ''
        : profile.displayName;
    card.appendChild(input);

    const actions = document.createElement('div');
    actions.className = 'modal-confirm-actions';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn modal-confirm-btn';
    backBtn.textContent = '← Geri';
    backBtn.addEventListener('click', () => onSwitchView('choose'));

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn btn--primary modal-confirm-btn';
    startBtn.textContent = 'Başla';
    startBtn.addEventListener('click', () => {
      onContinueP2P(input.value.trim() || 'Oyuncu');
    });

    actions.appendChild(backBtn);
    actions.appendChild(startBtn);
    card.appendChild(actions);
    backdrop.appendChild(card);
    return backdrop;
  }

  // 3) HESAP OLUŞTUR / GİRİŞ YAP (SAĞLAYICI -> [KAYIT PAROLASI] -> AD -> ŞİFRE)
  const isRegister = authView === 'register';

  const topRow = document.createElement('div');
  topRow.className = 'auth-header-row';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'btn btn--sm';
  backBtn.textContent = '← Geri';
  backBtn.addEventListener('click', () => onSwitchView('choose'));

  const title = document.createElement('h2');
  title.className = 'modal-confirm__title';
  title.textContent = isRegister ? 'Hesap Oluştur' : 'Giriş Yap';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'btn btn--sm';
  switchBtn.textContent = isRegister ? 'Giriş Yap' : 'Hesap Oluştur';
  switchBtn.addEventListener('click', () =>
    onSwitchView(isRegister ? 'login' : 'register'),
  );

  topRow.appendChild(backBtn);
  topRow.appendChild(title);
  topRow.appendChild(switchBtn);
  card.appendChild(topRow);

  // Proton Pass uyumu: form gönderiminde ve sağlayıcı sorgusunda DOM yerinde güncellenir
  const form = document.createElement('form');
  form.className = 'auth-form';
  form.method = 'post';
  form.action = '#';

  const providerInput = document.createElement('input');
  providerInput.type = 'text';
  providerInput.id = 'colokey-provider';
  providerInput.name = 'provider';
  providerInput.className = 'settings-text-input modal-confirm__input';
  providerInput.placeholder = 'Sağlayıcı (ör. velitegin veya tam adres)';
  providerInput.maxLength = 140;
  providerInput.autocomplete = 'off';
  providerInput.spellcheck = false;
  providerInput.value = providerInputDraft;
  providerInput.setAttribute('data-1p-ignore', 'true');
  providerInput.setAttribute('data-lpignore', 'true');
  providerInput.setAttribute('data-bwignore', 'true');
  providerInput.setAttribute('data-protonpass-ignore', 'true');
  form.appendChild(providerInput);

  const providerStatusEl = document.createElement('div');
  providerStatusEl.className = 'auth-provider-status';
  providerStatusEl.style.display = 'none';
  form.appendChild(providerStatusEl);

  let regSecretInput: HTMLInputElement | null = null;
  if (isRegister) {
    regSecretInput = document.createElement('input');
    regSecretInput.type = 'text';
    regSecretInput.id = 'colokey-invite-code';
    regSecretInput.name = 'invite-code';
    regSecretInput.className = 'settings-text-input modal-confirm__input';
    regSecretInput.placeholder = 'Kayıt parolası';
    regSecretInput.maxLength = 64;
    regSecretInput.autocomplete = 'off';
    regSecretInput.spellcheck = false;
    regSecretInput.style.display = 'none';
    regSecretInput.setAttribute('data-1p-ignore', 'true');
    regSecretInput.setAttribute('data-lpignore', 'true');
    regSecretInput.setAttribute('data-bwignore', 'true');
    regSecretInput.setAttribute('data-protonpass-ignore', 'true');
    form.appendChild(regSecretInput);
  }

  const userInput = document.createElement('input');
  userInput.type = 'text';
  userInput.id = 'colokey-username';
  userInput.name = 'username';
  userInput.className = 'settings-text-input modal-confirm__input';
  userInput.placeholder = 'Kullanıcı adı (ör. Veli)';
  userInput.maxLength = 18;
  userInput.autocomplete = 'username';
  userInput.required = true;
  form.appendChild(userInput);

  const passField = createPasswordField({
    id: 'colokey-password',
    name: 'password',
    placeholder: 'Şifre (en az 4 karakter)',
    autocomplete: isRegister ? 'new-password' : 'current-password',
    inputClassName: 'settings-text-input modal-confirm__input',
  });
  passField.input.required = true;
  form.appendChild(passField.wrapper);

  let confirmPassField: ReturnType<typeof createPasswordField> | null = null;
  if (isRegister) {
    confirmPassField = createPasswordField({
      id: 'colokey-confirm-password',
      name: 'confirm-password',
      placeholder: 'Şifre (tekrar)',
      autocomplete: 'new-password',
      inputClassName: 'settings-text-input modal-confirm__input',
    });
    confirmPassField.input.required = true;
    form.appendChild(confirmPassField.wrapper);
  }

  const errEl = document.createElement('div');
  errEl.className = 'auth-error';
  errEl.style.display = 'none';
  form.appendChild(errEl);

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn--primary modal-confirm-btn';
  submitBtn.textContent = isRegister ? 'Hesap Oluştur' : 'Giriş Yap';
  form.appendChild(submitBtn);

  let resolvedServerUrl: string | null = null;
  let resolvedRequiresSecret = false;
  let lastProbedRaw = '';
  let probeSeq = 0;
  let probeDebounce: number | null = null;
  let busy = false;

  const setFormError = (msg: string | null) => {
    if (msg) {
      errEl.textContent = `▲ ${msg}`;
      errEl.style.display = 'block';
    } else {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }
  };

  const setProviderStatus = (
    kind: 'none' | 'loading' | 'ok' | 'err',
    text = '',
  ) => {
    providerStatusEl.className = `auth-provider-status${
      kind === 'ok'
        ? ' auth-provider-status--ok'
        : kind === 'err'
          ? ' auth-provider-status--err'
          : ''
    }`;
    providerStatusEl.textContent = text;
    providerStatusEl.style.display = kind === 'none' ? 'none' : 'block';
  };

  const runProviderProbe = async (raw: string): Promise<string | null> => {
    const clean = raw.trim();
    onProviderDraftChange(clean);
    if (!clean) {
      resolvedServerUrl = null;
      resolvedRequiresSecret = false;
      lastProbedRaw = '';
      setProviderStatus('none');
      if (regSecretInput) regSecretInput.style.display = 'none';
      return null;
    }
    if (clean === lastProbedRaw && resolvedServerUrl) {
      return resolvedServerUrl;
    }
    const seq = ++probeSeq;
    resolvedServerUrl = null;
    setProviderStatus('loading', 'Sağlayıcı sorgulanıyor…');
    const res = await probeProvider(clean);
    if (seq !== probeSeq) return resolvedServerUrl;
    lastProbedRaw = clean;
    if (!res.ok) {
      resolvedServerUrl = null;
      resolvedRequiresSecret = false;
      if (regSecretInput) regSecretInput.style.display = 'none';
      setProviderStatus('err', `▲ ${res.error}`);
      return null;
    }
    resolvedServerUrl = res.serverUrl;
    resolvedRequiresSecret = res.requiresRegisterSecret;
    saveProviderInput(clean);
    setProviderStatus(
      'ok',
      `✓ Sağlayıcı bulundu: ${res.label}${res.requiresRegisterSecret && isRegister ? ' (Kayıt parolası gerekli)' : ''}`,
    );
    if (regSecretInput) {
      regSecretInput.style.display = res.requiresRegisterSecret
        ? 'block'
        : 'none';
    }
    return res.serverUrl;
  };

  providerInput.addEventListener('input', () => {
    const val = providerInput.value.trim();
    onProviderDraftChange(val);
    resolvedServerUrl = null;
    if (probeDebounce !== null) window.clearTimeout(probeDebounce);
    if (!val) {
      setProviderStatus('none');
      if (regSecretInput) regSecretInput.style.display = 'none';
      return;
    }
    probeDebounce = window.setTimeout(() => {
      probeDebounce = null;
      void runProviderProbe(providerInput.value);
    }, 450);
  });

  providerInput.addEventListener('blur', () => {
    if (probeDebounce !== null) {
      window.clearTimeout(probeDebounce);
      probeDebounce = null;
    }
    if (providerInput.value.trim()) {
      void runProviderProbe(providerInput.value);
    }
  });

  if (providerInputDraft.trim().length > 0) {
    void runProviderProbe(providerInputDraft);
  }

  const setFormBusy = (isBusy: boolean) => {
    busy = isBusy;
    submitBtn.disabled = isBusy;
    submitBtn.textContent = isBusy
      ? 'Bekleniyor…'
      : isRegister
        ? 'Hesap Oluştur'
        : 'Giriş Yap';
    backBtn.disabled = isBusy;
    switchBtn.disabled = isBusy;
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    if (probeDebounce !== null) {
      window.clearTimeout(probeDebounce);
      probeDebounce = null;
    }

    void (async () => {
      const rawProv = providerInput.value.trim();
      if (!rawProv) {
        setFormError('Lütfen bir sağlayıcı adı veya tam adresi girin.');
        return;
      }

      setFormError(null);
      setFormBusy(true);

      const targetUrl =
        resolvedServerUrl && rawProv === lastProbedRaw
          ? resolvedServerUrl
          : await runProviderProbe(rawProv);

      if (!targetUrl) {
        setFormBusy(false);
        setFormError(
          'Sağlayıcı bulunamadı. Lütfen sağlayıcının tam adresini girin.',
        );
        return;
      }

      const username = userInput.value.trim();
      const password = passField.input.value;
      const confirmPassword = confirmPassField?.input.value ?? '';
      const registerSecret = regSecretInput?.value.trim() ?? '';

      if (isRegister && resolvedRequiresSecret && !registerSecret) {
        setFormBusy(false);
        setFormError('Bu sağlayıcı için kayıt parolası gereklidir.');
        return;
      }
      if (username.length < 2) {
        setFormBusy(false);
        setFormError('Kullanıcı adı en az 2 karakter olmalıdır.');
        return;
      }
      if (password.length < 4) {
        setFormBusy(false);
        setFormError('Şifre en az 4 karakter olmalıdır.');
        return;
      }
      if (isRegister && password !== confirmPassword) {
        setFormBusy(false);
        setFormError('Şifreler eşleşmiyor.');
        return;
      }

      const client = new CloudSyncClient({ baseUrl: targetUrl });
      const res = isRegister
        ? await client.register({ username, password, registerSecret })
        : await client.login({ username, password });

      setFormBusy(false);
      if (!res.ok) {
        setFormError(res.error);
        return;
      }

      onCloudAuthenticated(res.session);
    })();
  });

  card.appendChild(form);
  backdrop.appendChild(card);
  return backdrop;
}

export interface RenderProfileModalParams {
  readonly profile: PlayerProfile;
  readonly cloudSession: CloudSession | null;
  readonly cloudClient: CloudSyncClient | null;
  readonly savedMatchCount: number;
  readonly onClose: () => void;
  readonly onNotify: (msg: string) => void;
  readonly onPasswordChanged: (session: CloudSession) => void;
  readonly onSwitchProvider: () => void;
  readonly onLogout: () => void;
  readonly onRenameP2P: (name: string) => void;
  readonly onOpenCloudSignIn: () => void;
}

export function renderProfileModal(params: RenderProfileModalParams): HTMLElement {
  const {
    profile,
    cloudSession,
    cloudClient,
    savedMatchCount,
    onClose,
    onNotify,
    onPasswordChanged,
    onSwitchProvider,
    onLogout,
    onRenameP2P,
    onOpenCloudSignIn,
  } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--narrow';

  const head = document.createElement('div');
  head.className = 'modal-card__head';
  head.innerHTML = `<h2 class="modal-card__title">${
    cloudSession ? 'Profil' : 'P2P Profili'
  }</h2>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn';
  closeBtn.textContent = 'Kapat';
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  card.appendChild(head);

  const meta = document.createElement('div');
  meta.className = 'profile-meta-row';
  if (cloudSession) {
    const provLabel = formatProviderShortLabel(cloudSession.serverUrl);
    meta.innerHTML = `
      <span>Hesap: <strong>${escapeHtml(cloudSession.displayName)}</strong> <span class="account-badge">${escapeHtml(provLabel)}</span></span>
      <strong>${savedMatchCount} kayıtlı maç</strong>
    `;
  } else {
    meta.innerHTML = `
      <span>Mod: <strong>P2P (Hesapsız · Sıralamasız)</strong></span>
      <strong>${escapeHtml(profile.displayName)}</strong>
    `;
  }
  card.appendChild(meta);

  if (cloudSession) {
    const pwSection = document.createElement('div');
    pwSection.className = 'settings-section';
    pwSection.innerHTML = `<div class="settings-section__title">Şifre Değiştir</div>`;

    const pwRow = document.createElement('div');
    pwRow.className = 'profile-password-row';

    const curPwField = createPasswordField({
      id: 'colokey-current-password',
      name: 'current-password',
      placeholder: 'Mevcut şifre',
      autocomplete: 'current-password',
    });

    const newPwField = createPasswordField({
      id: 'colokey-new-password',
      name: 'new-password',
      placeholder: 'Yeni şifre (en az 4 karakter)',
      autocomplete: 'new-password',
    });

    const changePwBtn = document.createElement('button');
    changePwBtn.type = 'button';
    changePwBtn.className = 'btn btn--primary';
    changePwBtn.textContent = 'Şifreyi Değiştir';
    changePwBtn.addEventListener('click', () => {
      if (!cloudClient) return;
      const currentPassword = curPwField.input.value;
      const newPassword = newPwField.input.value;
      if (currentPassword.length < 4 || newPassword.length < 4) {
        onNotify('Mevcut ve yeni şifre en az 4 karakter olmalıdır.');
        return;
      }
      changePwBtn.disabled = true;
      void cloudClient
        .changePassword(cloudSession.token, { currentPassword, newPassword })
        .then((res) => {
          changePwBtn.disabled = false;
          if (!res.ok) {
            onNotify(res.error);
            return;
          }
          curPwField.input.value = '';
          newPwField.input.value = '';
          onPasswordChanged(res.session);
        });
    });

    pwRow.appendChild(curPwField.wrapper);
    pwRow.appendChild(newPwField.wrapper);
    pwRow.appendChild(changePwBtn);
    pwSection.appendChild(pwRow);
    card.appendChild(pwSection);

    const acctActions = document.createElement('div');
    acctActions.className = 'profile-actions-grid';

    const switchProvBtn = document.createElement('button');
    switchProvBtn.type = 'button';
    switchProvBtn.className = 'btn';
    switchProvBtn.textContent = 'Sağlayıcı / Hesap Değiştir';
    switchProvBtn.addEventListener('click', onSwitchProvider);

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'btn';
    logoutBtn.textContent = 'Çıkış Yap (P2P Moda Geç)';
    logoutBtn.addEventListener('click', onLogout);

    acctActions.appendChild(switchProvBtn);
    acctActions.appendChild(logoutBtn);
    card.appendChild(acctActions);
  } else {
    const nameRow = document.createElement('div');
    nameRow.className = 'lobby-join-row';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'settings-text-input';
    nameInput.maxLength = 18;
    nameInput.value = profile.displayName;
    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'btn btn--primary';
    renameBtn.textContent = 'Adı Kaydet';
    renameBtn.addEventListener('click', () => onRenameP2P(nameInput.value));
    nameRow.appendChild(nameInput);
    nameRow.appendChild(renameBtn);
    card.appendChild(nameRow);

    const signInBtn = document.createElement('button');
    signInBtn.type = 'button';
    signInBtn.className = 'btn btn--primary';
    signInBtn.textContent = 'Bulut Sağlayıcıya Giriş Yap / Hesap Oluştur';
    signInBtn.addEventListener('click', onOpenCloudSignIn);
    card.appendChild(signInBtn);
  }

  backdrop.appendChild(card);
  return backdrop;
}
