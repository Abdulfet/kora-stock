/**
 * Progressive Auth & Multi-Tenant Onboarding Controller
 * Zero Breaking Changes: Compatible with existing Supabase client globals
 * Integrates with: create_organization_workspace, join_organization_by_code, get_my_workspaces
 */

const STORAGE_KEYS = {
  LANG: 'app_ui_lang',
  THEME: 'app_ui_theme',
  PENDING_INVITE: 'app_pending_invite_code',
  ACTIVE_ORG: 'app_active_org_id',
};

const I18N = {
  am: {
    loginTitle: 'እንኳን በደህና መጡ',
    loginSubtitle: 'ወደ ድርጅትዎ ወይም የግል መለያዎ ይግቡ።',
    registerTitle: 'አዲስ መለያ ይፍጠሩ',
    registerSubtitle: 'በ3 ቀላል ደረጃዎች በሰከንዶች ውስጥ ይጀምሩ።',
    stepMeta: (n) => `ደረጃ ${n} ከ 3`,
    stepNames: { 1: 'ማንነት', 2: 'ዓላማ ምርጫ', 3: 'ድርጅት ማዋቀር' },
    googleBtn: 'በGoogle ቀጥል',
    orDivider: 'ወይም',
    tabPhone: 'ስልክ (OTP)',
    tabEmail: 'ኢሜይል እና ሚስጥር ቃል',
    fullNameLabel: 'ሙሉ ስም',
    fullNamePlaceholder: 'ለምሳሌ፦ አበበ ከበደ',
    phoneLabel: 'ስልክ ቁጥር',
    phonePlaceholder: '09XX XXX XXX ወይም +251...',
    emailLabel: 'ኢሜይል',
    passwordLabel: 'የይለፍ ቃል',
    sendOtpBtn: 'የማረጋገጫ ኮድ ላክ',
    changePhone: 'ቀይር',
    enterOtpLabel: 'ባለ 6-አሃዝ ኮድ ያስገቡ',
    resendOtp: 'እንደገና ላክ',
    resendIn: (s) => `በ${s} ሰከንድ ውስጥ እንደገና መላክ ይችላሉ`,
    otpReady: 'ኮዱ አልደረስዎትም?',
    verifyOtpBtn: 'አረጋግጥ እና ቀጥል',
    loginBtn: 'ግባ',
    continueStep2Btn: 'ቀጥል (ደረጃ 2)',
    promptNewUser: 'አዲስ ተጠቃሚ ነዎት?',
    actionToRegister: 'አዲስ መለያ ይክፈቱ',
    promptHasAccount: 'ቀድሞ መለያ አለዎት?',
    actionToLogin: 'ይግቡ',
    haveInviteLink: 'ግብዣ ኮድ አለዎት? (Join with Invite Code)',
    invitePendingPrefix: 'የግብዣ ኮድ ተዘጋጅቷል፦',
    step2Title: 'እንዴት መጠቀም ይፈልጋሉ?',
    step2Subtitle: 'ዓላማዎን ይምረጡ — በኋላ ተጨማሪ ድርጅቶችን ማከል ይችላሉ።',
    pathOwnerTitle: 'አዲስ ድርጅት ክፈት',
    pathOwnerDesc: 'መጋዘን፣ ሽያጭ፣ ዱቤ እና ትራንስፖርት ለማስተዳደር።',
    pathStaffTitle: 'ያለ ድርጅት ተቀላቀል',
    pathStaffDesc: 'በድርጅቱ የተሰጠ ባለ 6-አሃዝ የግብዣ ኮድ በማስገባት።',
    pathPersonalTitle: 'የግል ገዢ / ኮሚሽን / ሹፌር',
    pathPersonalDesc: 'ድርጅት መክፈት ሳያስፈልግ ቀጥታ ለመግዛት፣ ኮሚሽን ለመሥራት ወይም ጭነት ለመውሰድ።',
    switchAccount: 'በሌላ መለያ ግባ',
    backBtn: 'ተመለስ',
    step3OrgTitle: 'ድርጅትዎን ያዋቅሩ',
    step3OrgSubtitle: 'ዋናውን መጋዘን እና ቅርንጫፍ በሰከንዶች ውስጥ እንከፍታለን።',
    orgNameLabel: 'የድርጅት ስም',
    orgNamePlaceholder: 'ለምሳሌ፦ ኮራ ብረታ ብረት ንግድ',
    industryLabel: 'የሥራ ዘርፍ',
    indMetal: 'ብረታ ብረት እና ግንባታ (Metal & Construction)',
    indWholesale: 'ጅምላ እና ችርቻሮ (Wholesale & Retail)',
    indBeverage: 'መጠጥ እና ምግብ አቅርቦት (Beverages & FMCG)',
    indPharmacy: 'ፋርማሲ እና የሕክምና ዕቃ (Pharmacy & Medical)',
    indTransport: 'ትራንስፖርት እና ሎጂስቲክስ (Transport & Logistics)',
    indManufacturing: 'ማምረቻ (Manufacturing)',
    indAgriculture: 'ግብርና እና የእርሻ ውጤቶች (Agriculture)',
    indGeneral: 'አጠቃላይ ንግድ (General Trading)',
    branchNameLabel: 'ዋና ቅርንጫፍ',
    defaultBranchValue: 'ዋና ቅርንጫፍ',
    currencyLabel: 'ገንዘብ',
    launchBtn: 'ጀምር',
    inviteTitle: 'በግብዣ ኮድ ይቀላቀሉ',
    inviteSubtitle: 'ከድርጅቱ አስተዳዳሪ የተሰጠዎትን ባለ 6-አሃዝ ኮድ ያስገቡ።',
    invitePreAuthSubtitle: 'ኮዱን ያስገቡና በGoogle፣ በስልክ ወይም በኢሜይል ሲገቡ ወዲያውኑ ይቀላቀላሉ።',
    inviteCodeLabel: 'ባለ 6-አሃዝ የግብዣ ኮድ',
    inviteLinkLabel: 'የግብዣ ሊንክ ወይም Token',
    useInviteLink: 'በግብዣ ሊንክ (Token) ይግቡ',
    use6DigitCode: 'በባለ 6-አሃዝ ኮድ ይግቡ',
    joinWorkspaceBtn: 'ድርጅቱን ተቀላቀል',
    continueWithInviteBtn: 'ኮዱን ይዘህ ቀጥል',
    pwStrength: ['', 'ደካማ — ቢያንስ 8 ፊደል እና ቁጥር ይጨምሩ', 'መካከለኛ — ትልቅ ፊደል ወይም ምልክት ይጨምሩ', 'ጥሩ የይለፍ ቃል', 'በጣም ጠንካራ የይለፍ ቃል'],
    errNameRequired: 'እባክዎ ሙሉ ስምዎን (ቢያንስ 2 ፊደል) ያስገቡ።',
    errPhoneInvalid: 'ትክክለኛ ስልክ ቁጥር ያስገቡ (ለምሳሌ 0911223344 ወይም +251911223344)።',
    errEmailInvalid: 'ትክክለኛ የኢሜይል አድራሻ ያስገቡ።',
    errPasswordShort: 'የይለፍ ቃል ቢያንስ 8 ፊደል መሆን አለበት።',
    errPasswordRequired: 'እባክዎ የይለፍ ቃልዎን ያስገቡ።',
    errOtpIncomplete: 'እባክዎ ሙሉ ባለ 6-አሃዝ ኮድ ያስገቡ።',
    errOrgName: 'የድርጅት ስም ቢያንስ 2 ፊደል መሆን አለበት።',
    errBranchName: 'እባክዎ የዋና ቅርንጫፍ ስም ያስገቡ።',
    errInviteInvalid: 'እባክዎ ትክክለኛ ባለ 6-አሃዝ ኮድ ወይም የግብዣ Token ያስገቡ።',
    infoCheckEmail: 'የማረጋገጫ ኢሜይል ተልኳል። እባክዎ ኢሜይልዎን ከፍተው ሊንኩን ይጫኑ።',
    infoOtpSent: (p) => `ኮድ ወደ ${p} ተልኳል።`,
    errGenericAuth: 'መግባት አልተቻለም። መረጃዎን አረጋግጠው እንደገና ይሞክሩ።',
    errInvalidCreds: 'ኢሜይል ወይም የይለፍ ቃል የተሳሳተ ነው።',
    errUserExists: 'ይህ ኢሜይል ቀድሞ ተመዝግቧል። እባክዎ ይግቡ።',
    errInviteExpired: 'ይህ የግብዣ ኮድ ጊዜው አልፎበታል። አዲስ ኮድ ይጠይቁ።',
    errInviteNotFound: 'የግብዣ ኮዱ አልተገኘም ወይም የተሳሳተ ነው።',
    themeLabels: { auto: 'Auto', light: 'ብርሃን', dark: 'ጨለማ' },
  },
  en: {
    loginTitle: 'Welcome back',
    loginSubtitle: 'Sign in to your organization or personal account.',
    registerTitle: 'Create your account',
    registerSubtitle: 'Get started in 3 quick steps — takes under a minute.',
    stepMeta: (n) => `Step ${n} of 3`,
    stepNames: { 1: 'Identity', 2: 'Choose Path', 3: 'Workspace Setup' },
    googleBtn: 'Continue with Google',
    orDivider: 'or',
    tabPhone: 'Phone (OTP)',
    tabEmail: 'Email & Password',
    fullNameLabel: 'Full name',
    fullNamePlaceholder: 'e.g. Abebe Kebede',
    phoneLabel: 'Phone number',
    phonePlaceholder: '09XX XXX XXX or +251...',
    emailLabel: 'Email address',
    passwordLabel: 'Password',
    sendOtpBtn: 'Send verification code',
    changePhone: 'Change',
    enterOtpLabel: 'Enter 6-digit code',
    resendOtp: 'Resend code',
    resendIn: (s) => `Resend available in ${s}s`,
    otpReady: "Didn't receive a code?",
    verifyOtpBtn: 'Verify & Continue',
    loginBtn: 'Sign in',
    continueStep2Btn: 'Continue to Step 2',
    promptNewUser: 'New here?',
    actionToRegister: 'Create an account',
    promptHasAccount: 'Already have an account?',
    actionToLogin: 'Sign in',
    haveInviteLink: 'Have an invite code? Join workspace',
    invitePendingPrefix: 'Invite code ready:',
    step2Title: 'How will you use the app?',
    step2Subtitle: 'Choose your starting path — you can add more organizations anytime.',
    pathOwnerTitle: 'Create a New Organization',
    pathOwnerDesc: 'Manage warehouse inventory, sales, credit (dube), and dispatch.',
    pathStaffTitle: 'Join an Existing Organization',
    pathStaffDesc: 'Enter the 6-digit invite code shared by your team admin.',
    pathPersonalTitle: 'Personal Buyer / Broker / Driver',
    pathPersonalDesc: 'Buy directly, earn commissions, or take loads without opening a company.',
    switchAccount: 'Sign in with a different account',
    backBtn: 'Back',
    step3OrgTitle: 'Set up your organization',
    step3OrgSubtitle: 'We will create your workspace and default branch automatically.',
    orgNameLabel: 'Organization name',
    orgNamePlaceholder: 'e.g. Kora Metal Trading',
    industryLabel: 'Industry',
    indMetal: 'Metal & Construction',
    indWholesale: 'Wholesale & Retail',
    indBeverage: 'Beverages & FMCG',
    indPharmacy: 'Pharmacy & Medical',
    indTransport: 'Transport & Logistics',
    indManufacturing: 'Manufacturing',
    indAgriculture: 'Agriculture & Produce',
    indGeneral: 'General Trading',
    branchNameLabel: 'Default branch',
    defaultBranchValue: 'Main Branch',
    currencyLabel: 'Currency',
    launchBtn: 'Launch Workspace',
    inviteTitle: 'Join with invite code',
    inviteSubtitle: 'Enter the 6-digit code provided by your organization administrator.',
    invitePreAuthSubtitle: 'Enter your code now — we will join you automatically right after sign-in.',
    inviteCodeLabel: '6-digit invite code',
    inviteLinkLabel: 'Invite link or token',
    useInviteLink: 'Use invite link / token instead',
    use6DigitCode: 'Use 6-digit code instead',
    joinWorkspaceBtn: 'Join Organization',
    continueWithInviteBtn: 'Continue with code',
    pwStrength: ['', 'Weak — use at least 8 characters and a number', 'Fair — add an uppercase letter or symbol', 'Good password', 'Strong password'],
    errNameRequired: 'Please enter your full name (at least 2 characters).',
    errPhoneInvalid: 'Enter a valid phone number (e.g. 0911223344 or +251911223344).',
    errEmailInvalid: 'Please enter a valid email address.',
    errPasswordShort: 'Password must be at least 8 characters.',
    errPasswordRequired: 'Please enter your password.',
    errOtpIncomplete: 'Please enter all 6 digits of the verification code.',
    errOrgName: 'Organization name must be at least 2 characters.',
    errBranchName: 'Please enter a default branch name.',
    errInviteInvalid: 'Please enter a valid 6-digit invite code or token.',
    infoCheckEmail: 'Verification link sent. Please check your email inbox to confirm.',
    infoOtpSent: (p) => `Verification code sent to ${p}.`,
    errGenericAuth: 'Authentication failed. Please check your details and try again.',
    errInvalidCreds: 'Incorrect email or password.',
    errUserExists: 'An account with this email already exists. Please sign in.',
    errInviteExpired: 'This invite code has expired. Please request a new one.',
    errInviteNotFound: 'Invite code not found or invalid.',
    themeLabels: { auto: 'Auto', light: 'Light', dark: 'Dark' },
  },
};

export function initProgressiveAuth(options = {}) {
  const supabase = resolveSupabaseClient(options);
  const onComplete = typeof options.onComplete === 'function'
    ? options.onComplete
    : defaultOnComplete;
  const redirectUrl = options.redirectTo || window.location.origin + window.location.pathname;

  const state = {
    lang: localStorage.getItem(STORAGE_KEYS.LANG) || 'am',
    theme: localStorage.getItem(STORAGE_KEYS.THEME) || 'auto',
    authMode: 'login',       // 'login' | 'register'
    authMethod: 'phone',     // 'phone' | 'email'
    inviteInputMode: 'code', // 'code' | 'token'
    currentView: 'auth',     // 'auth' | 'step2' | 'step3org' | 'invite'
    inviteReturnView: 'auth',
    phoneNormalized: '',
    otpCooldown: 0,
    otpTimerHandle: null,
    session: null,
    isSubmitting: false,
  };

  // DOM References
  const el = {
    card: document.getElementById('auth-card'),
    btnLang: document.getElementById('btn-lang-toggle'),
    btnTheme: document.getElementById('btn-theme-toggle'),
    themeIcon: document.getElementById('theme-icon'),
    themeLabel: document.getElementById('theme-label'),
    progress: document.getElementById('wizard-progress'),
    stepText: document.getElementById('wizard-step-text'),
    stepLabel: document.getElementById('wizard-step-label'),
    stepSegs: document.querySelectorAll('[data-step-seg]'),
    alert: document.getElementById('auth-alert'),
    alertText: document.getElementById('auth-alert-text'),

    viewAuth: document.getElementById('view-auth'),
    viewStep2: document.getElementById('view-step-2'),
    viewStep3Org: document.getElementById('view-step-3-org'),
    viewInvite: document.getElementById('view-invite-join'),

    authTitle: document.getElementById('auth-title'),
    authSubtitle: document.getElementById('auth-subtitle'),
    pendingBanner: document.getElementById('pending-invite-banner'),
    pendingValue: document.getElementById('pending-invite-value'),
    btnClearInvite: document.getElementById('btn-clear-invite'),
    btnGoogle: document.getElementById('btn-google-auth'),

    tabPhone: document.getElementById('tab-phone'),
    tabEmail: document.getElementById('tab-email'),
    panelPhone: document.getElementById('panel-phone'),
    panelEmail: document.getElementById('panel-email'),

    phoneEntryStage: document.getElementById('phone-entry-stage'),
    phoneOtpStage: document.getElementById('phone-otp-stage'),
    phoneNameGroup: document.getElementById('phone-name-group'),
    inputPhoneName: document.getElementById('input-phone-name'),
    errPhoneName: document.getElementById('err-phone-name'),
    inputPhone: document.getElementById('input-phone'),
    errPhone: document.getElementById('err-phone'),
    btnPhoneSend: document.getElementById('btn-phone-send'),
    otpSentTo: document.getElementById('otp-sent-to'),
    btnOtpChangePhone: document.getElementById('btn-otp-change-phone'),
    otpDigits: Array.from(document.querySelectorAll('.otp-digit')),
    errOtp: document.getElementById('err-otp'),
    otpTimerText: document.getElementById('otp-timer-text'),
    btnOtpResend: document.getElementById('btn-otp-resend'),
    btnOtpVerify: document.getElementById('btn-otp-verify'),

    emailNameGroup: document.getElementById('email-name-group'),
    inputEmailName: document.getElementById('input-email-name'),
    errEmailName: document.getElementById('err-email-name'),
    inputEmail: document.getElementById('input-email'),
    errEmail: document.getElementById('err-email'),
    inputPassword: document.getElementById('input-password'),
    btnTogglePw: document.getElementById('btn-toggle-pw'),
    errPassword: document.getElementById('err-password'),
    pwStrengthWrap: document.getElementById('pw-strength-wrap'),
    pwStrengthLabel: document.getElementById('pw-strength-label'),
    btnEmailSubmit: document.getElementById('btn-email-submit'),

    authModePrompt: document.getElementById('auth-mode-prompt'),
    btnSwitchAuthMode: document.getElementById('btn-switch-auth-mode'),
    btnOpenInvite: document.getElementById('btn-open-invite'),

    pathCards: document.querySelectorAll('.path-card'),
    btnStep2Signout: document.getElementById('btn-step2-signout'),

    btnStep3OrgBack: document.getElementById('btn-step3-org-back'),
    formCreateOrg: document.getElementById('form-create-org'),
    inputOrgName: document.getElementById('input-org-name'),
    errOrgName: document.getElementById('err-org-name'),
    inputOrgIndustry: document.getElementById('input-org-industry'),
    inputBranchName: document.getElementById('input-branch-name'),
    errBranchName: document.getElementById('err-branch-name'),
    inputOrgCurrency: document.getElementById('input-org-currency'),
    btnLaunchWorkspace: document.getElementById('btn-launch-workspace'),

    btnInviteBack: document.getElementById('btn-invite-back'),
    inviteSubtitle: document.getElementById('invite-subtitle'),
    formJoinInvite: document.getElementById('form-join-invite'),
    invite6DigitWrap: document.getElementById('invite-6digit-wrap'),
    inviteTokenWrap: document.getElementById('invite-token-wrap'),
    inviteDigits: Array.from(document.querySelectorAll('.invite-digit')),
    inputInviteToken: document.getElementById('input-invite-token'),
    errInvite: document.getElementById('err-invite'),
    btnToggleInviteMode: document.getElementById('btn-toggle-invite-mode'),
    btnJoinSubmit: document.getElementById('btn-join-submit'),
  };

  // --- Helpers ---
  const t = () => I18N[state.lang] || I18N.am;

  function showAlert(message, variant = 'error') {
    el.alertText.textContent = message;
    el.alert.className = 'auth-alert' + (variant === 'success' ? ' is-success' : variant === 'info' ? ' is-info' : '');
    el.alert.hidden = false;
  }

  function clearAlert() {
    el.alert.hidden = true;
    el.alertText.textContent = '';
  }

  function setFieldError(inputEl, errEl, message) {
    if (errEl) errEl.textContent = message || '';
    if (inputEl) inputEl.classList.toggle('is-invalid', Boolean(message));
  }

  function setButtonLoading(button, isLoading, fallbackLabel) {
    state.isSubmitting = isLoading;
    button.disabled = isLoading;
    if (isLoading) {
      button.dataset.prevHtml = button.innerHTML;
      button.innerHTML = `<span class="auth-spinner" aria-hidden="true"></span>`;
    } else if (button.dataset.prevHtml) {
      button.innerHTML = fallbackLabel || button.dataset.prevHtml;
      delete button.dataset.prevHtml;
    }
  }

  function normalizePhone(raw) {
    const cleaned = String(raw || '').replace(/[\s\-()]/g, '');
    if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
    // Ethiopian local mobile formats: 09XXXXXXXX or 07XXXXXXXX or 9XXXXXXXX
    if (/^0[79]\d{8}$/.test(cleaned)) return '+251' + cleaned.slice(1);
    if (/^[79]\d{8}$/.test(cleaned)) return '+251' + cleaned;
    if (/^251[79]\d{8}$/.test(cleaned)) return '+' + cleaned;
    return null;
  }

  function scorePassword(pw) {
    if (!pw) return 0;
    let score = 1;
    if (pw.length >= 8 && /\d/.test(pw)) score = 2;
    if (pw.length >= 8 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw)) score = 3;
    if (pw.length >= 10 && /[^a-zA-Z0-9]/.test(pw) && score >= 3) score = 4;
    return score;
  }

  function extractInviteCodeFromInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    try {
      if (/^https?:\/\//i.test(trimmed)) {
        const parsed = new URL(trimmed);
        return (parsed.searchParams.get('invite') || parsed.searchParams.get('code') || '').trim();
      }
    } catch (_) {
      // Fallback to raw token
    }
    return trimmed;
  }

  function mapAuthError(err) {
    const msg = String(err?.message || '').toLowerCase();
    const dict = t();
    if (msg.includes('invalid login credentials')) return dict.errInvalidCreds;
    if (msg.includes('user already registered')) return dict.errUserExists;
    if (msg.includes('expired')) return dict.errInviteExpired;
    if (msg.includes('invalid invite') || msg.includes('not found')) return dict.errInviteNotFound;
    return err?.message || dict.errGenericAuth;
  }

  // --- Theme & Language ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    const icons = { auto: '◐', light: '☀', dark: '☾' };
    el.themeIcon.textContent = icons[theme] || '◐';
    el.themeLabel.textContent = t().themeLabels[theme] || theme;
  }

  function applyTranslations() {
    const dict = t();
    document.documentElement.lang = state.lang;
    el.btnLang.textContent = state.lang === 'am' ? 'EN' : 'አማ';
    el.themeLabel.textContent = dict.themeLabels[state.theme];

    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (typeof dict[key] === 'string') {
        node.textContent = dict[key];
      }
    });

    el.inputPhoneName.placeholder = dict.fullNamePlaceholder;
    el.inputEmailName.placeholder = dict.fullNamePlaceholder;
    el.inputPhone.placeholder = dict.phonePlaceholder;
    el.inputOrgName.placeholder = dict.orgNamePlaceholder;
    if (!el.inputBranchName.dataset.touched) {
      el.inputBranchName.value = dict.defaultBranchValue;
    }

    updateAuthModeUI();
    updateInviteViewCopy();
    updatePasswordStrengthUI();
    updateWizardProgress();
  }

  // --- View & Stepper Management ---
  function showView(viewName) {
    state.currentView = viewName;
    clearAlert();

    el.viewAuth.hidden = viewName !== 'auth';
    el.viewStep2.hidden = viewName !== 'step2';
    el.viewStep3Org.hidden = viewName !== 'step3org';
    el.viewInvite.hidden = viewName !== 'invite';

    el.card.classList.toggle('is-wide', viewName === 'step2' || viewName === 'step3org');
    updateWizardProgress();
    updateInviteViewCopy();
  }

  function updateWizardProgress() {
    const dict = t();
    let stepNum = 0;
    if (state.currentView === 'auth' && state.authMode === 'register') stepNum = 1;
    if (state.currentView === 'step2') stepNum = 2;
    if (state.currentView === 'step3org' || (state.currentView === 'invite' && state.session)) stepNum = 3;

    el.progress.hidden = stepNum === 0;
    if (stepNum > 0) {
      el.stepText.textContent = dict.stepMeta(stepNum);
      el.stepLabel.textContent = dict.stepNames[stepNum];
      el.stepSegs.forEach((seg) => {
        const idx = Number(seg.getAttribute('data-step-seg'));
        seg.classList.toggle('is-done', idx < stepNum);
        seg.classList.toggle('is-current', idx === stepNum);
      });
    }
  }

  function updateAuthModeUI() {
    const dict = t();
    const isRegister = state.authMode === 'register';

    el.authTitle.textContent = isRegister ? dict.registerTitle : dict.loginTitle;
    el.authSubtitle.textContent = isRegister ? dict.registerSubtitle : dict.loginSubtitle;

    el.phoneNameGroup.hidden = !isRegister;
    el.emailNameGroup.hidden = !isRegister;
    el.pwStrengthWrap.hidden = !isRegister;
    el.inputPassword.autocomplete = isRegister ? 'new-password' : 'current-password';
    el.btnEmailSubmit.textContent = isRegister ? dict.continueStep2Btn : dict.loginBtn;

    el.authModePrompt.textContent = isRegister ? dict.promptHasAccount : dict.promptNewUser;
    el.btnSwitchAuthMode.textContent = isRegister ? dict.actionToLogin : dict.actionToRegister;
    updateWizardProgress();
  }

  function updateAuthMethodUI(method) {
    state.authMethod = method;
    const isPhone = method === 'phone';
    el.tabPhone.setAttribute('aria-selected', String(isPhone));
    el.tabEmail.setAttribute('aria-selected', String(!isPhone));
    el.panelPhone.hidden = !isPhone;
    el.panelEmail.hidden = isPhone;
    clearAlert();
  }

  function updatePendingInviteBanner() {
    const code = sessionStorage.getItem(STORAGE_KEYS.PENDING_INVITE);
    if (code) {
      el.pendingValue.textContent = code.length > 10 ? `${code.slice(0, 8)}...` : code;
      el.pendingBanner.hidden = false;
    } else {
      el.pendingBanner.hidden = true;
    }
  }

  function updateInviteViewCopy() {
    const dict = t();
    const isAuthed = Boolean(state.session);
    el.inviteSubtitle.textContent = isAuthed ? dict.inviteSubtitle : dict.invitePreAuthSubtitle;
    el.btnJoinSubmit.textContent = isAuthed ? dict.joinWorkspaceBtn : dict.continueWithInviteBtn;
    el.btnToggleInviteMode.textContent = state.inviteInputMode === 'code' ? dict.useInviteLink : dict.use6DigitCode;
    el.invite6DigitWrap.hidden = state.inviteInputMode !== 'code';
    el.inviteTokenWrap.hidden = state.inviteInputMode !== 'token';
  }

  function updatePasswordStrengthUI() {
    const score = scorePassword(el.inputPassword.value);
    el.pwStrengthWrap.setAttribute('data-score', String(score));
    el.pwStrengthLabel.textContent = t().pwStrength[score] || '';
  }

  // --- 6-Digit Box Controller (Auto-Advance, Backspace, Paste) ---
  function bindSixDigitInputs(inputs, onCompleteInput) {
    inputs.forEach((box, idx) => {
      box.addEventListener('input', (e) => {
        const digits = e.target.value.replace(/\D/g, '');
        if (!digits) {
          e.target.value = '';
          return;
        }
        if (digits.length > 1) {
          digits.slice(0, inputs.length).split('').forEach((d, i) => {
            if (inputs[i]) inputs[i].value = d;
          });
          const focusIdx = Math.min(digits.length, inputs.length - 1);
          inputs[focusIdx].focus();
        } else {
          e.target.value = digits;
          if (idx < inputs.length - 1) inputs[idx + 1].focus();
        }
        const full = inputs.map((b) => b.value).join('');
        if (full.length === inputs.length && typeof onCompleteInput === 'function') {
          onCompleteInput(full);
        }
      });

      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !box.value && idx > 0) {
          inputs[idx - 1].value = '';
          inputs[idx - 1].focus();
        }
      });

      box.addEventListener('paste', (e) => {
        e.preventDefault();
        const pasted = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '');
        if (!pasted) return;
        pasted.slice(0, inputs.length).split('').forEach((d, i) => {
          if (inputs[i]) inputs[i].value = d;
        });
        const focusIdx = Math.min(pasted.length, inputs.length - 1);
        inputs[focusIdx].focus();
        const full = inputs.map((b) => b.value).join('');
        if (full.length === inputs.length && typeof onCompleteInput === 'function') {
          onCompleteInput(full);
        }
      });
    });
  }

  function startOtpTimer(seconds = 60) {
    clearInterval(state.otpTimerHandle);
    state.otpCooldown = seconds;
    el.btnOtpResend.disabled = true;
    const render = () => {
      if (state.otpCooldown > 0) {
        el.otpTimerText.textContent = t().resendIn(state.otpCooldown);
      } else {
        el.otpTimerText.textContent = t().otpReady;
        el.btnOtpResend.disabled = false;
        clearInterval(state.otpTimerHandle);
      }
    };
    render();
    state.otpTimerHandle = setInterval(() => {
      state.otpCooldown -= 1;
      render();
    }, 1000);
  }

  // --- Post-Auth Routing (OAuth Skip to Step 2, Pending Invite Auto-Join, Existing User Direct Entry) ---
  async function handleAuthenticatedSession(session) {
    state.session = session;
    if (!session?.user) return;

    try {
      // 1) Pending invite code ካለ በቀጥታ ድርጅቱን ማቀላቀል
      const pendingInvite = sessionStorage.getItem(STORAGE_KEYS.PENDING_INVITE);
      if (pendingInvite) {
        const { data: joined, error: joinErr } = await supabase.rpc('join_organization_by_code', {
          p_invite_code: pendingInvite,
        });
        sessionStorage.removeItem(STORAGE_KEYS.PENDING_INVITE);
        updatePendingInviteBanner();

        if (!joinErr && joined?.organization?.id) {
          localStorage.setItem(STORAGE_KEYS.ACTIVE_ORG, joined.organization.id);
          await finishAuth({
            session,
            mode: 'business',
            activeOrgId: joined.organization.id,
            organization: joined.organization,
            membership: joined.membership,
          });
          return;
        }
        if (joinErr) {
          showAlert(mapAuthError(joinErr), 'error');
        }
      }

      // 2) ነባር Workspaces እና Profile ሁኔታ ማጣራት
      const [workspacesRes, profileRes] = await Promise.all([
        supabase.rpc('get_my_workspaces'),
        supabase
          .from('profiles')
          .select('id, full_name, default_org_id, account_mode')
          .eq('id', session.user.id)
          .maybeSingle(),
      ]);

      const workspaces = Array.isArray(workspacesRes.data) ? workspacesRes.data : [];
      const profile = profileRes.data;

      // ቀድሞ ድርጅት ያለው ተጠቃሚ -> በቀጥታ ወደ ዳሽቦርድ
      if (workspaces.length > 0) {
        const activeOrgId = profile?.default_org_id || workspaces[0].organization_id;
        localStorage.setItem(STORAGE_KEYS.ACTIVE_ORG, activeOrgId);
        await finishAuth({
          session,
          mode: profile?.account_mode || 'business',
          activeOrgId,
          workspaces,
          profile,
        });
        return;
      }

      // ቀድሞ "Personal / Partner" የመረጠ ተጠቃሚ (metadata flag ካለው) -> በቀጥታ ወደ ዳሽቦርድ
      const onboardingDone = Boolean(session.user.user_metadata?.onboarding_completed);
      if (onboardingDone && profile?.account_mode === 'personal') {
        await finishAuth({
          session,
          mode: 'personal',
          activeOrgId: null,
          workspaces: [],
          profile,
        });
        return;
      }

      // 3) አዲስ ተጠቃሚ (Google OAuth ወይም Step 1 የጨረሰ) -> በቀጥታ ወደ Step 2 (Choose Path)
      showView('step2');
    } catch (err) {
      showAlert(mapAuthError(err), 'error');
      showView('step2');
    }
  }

  async function finishAuth(context) {
    window.dispatchEvent(new CustomEvent('app:auth-ready', { detail: context }));
    await onComplete(context);
  }

  // --- Auth Actions ---
  async function handleGoogleOAuth() {
    clearAlert();
    setButtonLoading(el.btnGoogle, true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          queryParams: { access_type: 'offline', prompt: 'select_account' },
        },
      });
      if (error) throw error;
    } catch (err) {
      setButtonLoading(el.btnGoogle, false);
      showAlert(mapAuthError(err), 'error');
    }
  }

  async function handleSendPhoneOtp(e) {
    e.preventDefault();
    clearAlert();
    const dict = t();
    let valid = true;

    const fullName = el.inputPhoneName.value.trim();
    if (state.authMode === 'register' && fullName.length < 2) {
      setFieldError(el.inputPhoneName, el.errPhoneName, dict.errNameRequired);
      valid = false;
    } else {
      setFieldError(el.inputPhoneName, el.errPhoneName, '');
    }

    const normalized = normalizePhone(el.inputPhone.value);
    if (!normalized) {
      setFieldError(el.inputPhone, el.errPhone, dict.errPhoneInvalid);
      valid = false;
    } else {
      setFieldError(el.inputPhone, el.errPhone, '');
    }

    if (!valid) return;

    state.phoneNormalized = normalized;
    setButtonLoading(el.btnPhoneSend, true);

    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: normalized,
        options: {
          shouldCreateUser: true,
          data: fullName ? { full_name: fullName } : undefined,
        },
      });
      if (error) throw error;

      el.otpSentTo.textContent = dict.infoOtpSent(normalized);
      el.phoneEntryStage.hidden = true;
      el.phoneOtpStage.hidden = false;
      el.otpDigits.forEach((b) => { b.value = ''; });
      el.otpDigits[0].focus();
      startOtpTimer(60);
    } catch (err) {
      showAlert(mapAuthError(err), 'error');
    } finally {
      setButtonLoading(el.btnPhoneSend, false, dict.sendOtpBtn);
    }
  }

  async function handleVerifyOtp() {
    clearAlert();
    const dict = t();
    const token = el.otpDigits.map((b) => b.value).join('');
    if (token.length !== 6) {
      el.errOtp.textContent = dict.errOtpIncomplete;
      return;
    }
    el.errOtp.textContent = '';

    setButtonLoading(el.btnOtpVerify, true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        phone: state.phoneNormalized,
        token,
        type: 'sms',
      });
      if (error) throw error;
      if (data?.session) {
        await handleAuthenticatedSession(data.session);
      }
    } catch (err) {
      el.errOtp.textContent = mapAuthError(err);
    } finally {
      setButtonLoading(el.btnOtpVerify, false, dict.verifyOtpBtn);
    }
  }

  async function handleEmailAuth(e) {
    e.preventDefault();
    clearAlert();
    const dict = t();
    const isRegister = state.authMode === 'register';
    let valid = true;

    const fullName = el.inputEmailName.value.trim();
    const email = el.inputEmail.value.trim().toLowerCase();
    const password = el.inputPassword.value;

    if (isRegister && fullName.length < 2) {
      setFieldError(el.inputEmailName, el.errEmailName, dict.errNameRequired);
      valid = false;
    } else {
      setFieldError(el.inputEmailName, el.errEmailName, '');
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError(el.inputEmail, el.errEmail, dict.errEmailInvalid);
      valid = false;
    } else {
      setFieldError(el.inputEmail, el.errEmail, '');
    }

    if (isRegister && password.length < 8) {
      setFieldError(el.inputPassword, el.errPassword, dict.errPasswordShort);
      valid = false;
    } else if (!isRegister && !password) {
      setFieldError(el.inputPassword, el.errPassword, dict.errPasswordRequired);
      valid = false;
    } else {
      setFieldError(el.inputPassword, el.errPassword, '');
    }

    if (!valid) return;

    setButtonLoading(el.btnEmailSubmit, true);
    try {
      if (isRegister) {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: redirectUrl,
            data: { full_name: fullName },
          },
        });
        if (error) throw error;

        if (data?.session) {
          await handleAuthenticatedSession(data.session);
        } else {
          showAlert(dict.infoCheckEmail, 'success');
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        if (data?.session) {
          await handleAuthenticatedSession(data.session);
        }
      }
    } catch (err) {
      showAlert(mapAuthError(err), 'error');
    } finally {
      setButtonLoading(
        el.btnEmailSubmit,
        false,
        isRegister ? dict.continueStep2Btn : dict.loginBtn
      );
    }
  }

  // --- Step 2 Path Handlers ---
  async function handleChoosePath(path) {
    clearAlert();
    if (path === 'owner') {
      showView('step3org');
      el.inputOrgName.focus();
      return;
    }

    if (path === 'staff') {
      state.inviteReturnView = 'step2';
      showView('invite');
      el.inviteDigits[0].focus();
      return;
    }

    if (path === 'personal') {
      const card = document.querySelector('.path-card[data-path="personal"]');
      if (card) card.disabled = true;
      try {
        const userId = state.session?.user?.id;
        if (!userId) throw new Error('Session expired');

        const [profileUpdate, metaUpdate] = await Promise.all([
          supabase.from('profiles').update({ account_mode: 'personal' }).eq('id', userId),
          supabase.auth.updateUser({ data: { onboarding_completed: true } }),
        ]);

        if (profileUpdate.error) throw profileUpdate.error;
        if (metaUpdate.error) throw metaUpdate.error;

        localStorage.removeItem(STORAGE_KEYS.ACTIVE_ORG);
        await finishAuth({
          session: state.session,
          mode: 'personal',
          activeOrgId: null,
          workspaces: [],
        });
      } catch (err) {
        showAlert(mapAuthError(err), 'error');
      } finally {
        if (card) card.disabled = false;
      }
    }
  }

  // --- Step 3A: Create Organization Workspace (Atomic RPC) ---
  async function handleCreateOrganization(e) {
    e.preventDefault();
    clearAlert();
    const dict = t();
    let valid = true;

    const orgName = el.inputOrgName.value.trim();
    const branchName = el.inputBranchName.value.trim();
    const industry = el.inputOrgIndustry.value;
    const currency = el.inputOrgCurrency.value;

    if (orgName.length < 2) {
      setFieldError(el.inputOrgName, el.errOrgName, dict.errOrgName);
      valid = false;
    } else {
      setFieldError(el.inputOrgName, el.errOrgName, '');
    }

    if (branchName.length < 1) {
      setFieldError(el.inputBranchName, el.errBranchName, dict.errBranchName);
      valid = false;
    } else {
      setFieldError(el.inputBranchName, el.errBranchName, '');
    }

    if (!valid) return;

    setButtonLoading(el.btnLaunchWorkspace, true);
    try {
      const { data, error } = await supabase.rpc('create_organization_workspace', {
        p_name: orgName,
        p_industry_type: industry,
        p_currency: currency,
        p_default_branch_name: branchName,
      });
      if (error) throw error;

      await supabase.auth.updateUser({ data: { onboarding_completed: true } });

      const activeOrgId = data.organization.id;
      localStorage.setItem(STORAGE_KEYS.ACTIVE_ORG, activeOrgId);

      await finishAuth({
        session: state.session,
        mode: 'business',
        activeOrgId,
        organization: data.organization,
        defaultBranch: data.default_branch,
        membership: data.membership,
      });
    } catch (err) {
      showAlert(mapAuthError(err), 'error');
    } finally {
      setButtonLoading(el.btnLaunchWorkspace, false, dict.launchBtn);
    }
  }

  // --- Step 3B / Pre-Auth: Join by Invite Code ---
  async function handleInviteSubmit(e) {
    e.preventDefault();
    clearAlert();
    const dict = t();

    const rawCode = state.inviteInputMode === 'code'
      ? el.inviteDigits.map((b) => b.value).join('')
      : extractInviteCodeFromInput(el.inputInviteToken.value);

    const isValid6Digit = /^\d{6}$/.test(rawCode);
    const isValidToken = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCode);

    if (!isValid6Digit && !isValidToken) {
      el.errInvite.textContent = dict.errInviteInvalid;
      return;
    }
    el.errInvite.textContent = '';

    // ገና ያልገባ ተጠቃሚ -> ኮዱን አስቀምጦ ወደ ፈጣን መግቢያ/ምዝገባ ይመራዋል
    if (!state.session) {
      sessionStorage.setItem(STORAGE_KEYS.PENDING_INVITE, rawCode);
      updatePendingInviteBanner();
      state.authMode = 'register';
      updateAuthModeUI();
      showView('auth');
      return;
    }

    // የገባ ተጠቃሚ -> በቀጥታ join_organization_by_code RPC ይጠራል
    setButtonLoading(el.btnJoinSubmit, true);
    try {
      const { data, error } = await supabase.rpc('join_organization_by_code', {
        p_invite_code: rawCode,
      });
      if (error) throw error;

      await supabase.auth.updateUser({ data: { onboarding_completed: true } });

      const activeOrgId = data.organization.id;
      localStorage.setItem(STORAGE_KEYS.ACTIVE_ORG, activeOrgId);

      await finishAuth({
        session: state.session,
        mode: 'business',
        activeOrgId,
        organization: data.organization,
        membership: data.membership,
        defaultBranch: data.default_branch,
      });
    } catch (err) {
      el.errInvite.textContent = mapAuthError(err);
    } finally {
      setButtonLoading(el.btnJoinSubmit, false, dict.joinWorkspaceBtn);
    }
  }

  // --- Event Listeners ---
  el.btnLang.addEventListener('click', () => {
    state.lang = state.lang === 'am' ? 'en' : 'am';
    localStorage.setItem(STORAGE_KEYS.LANG, state.lang);
    applyTranslations();
  });

  el.btnTheme.addEventListener('click', () => {
    const order = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(state.theme) + 1) % order.length];
    applyTheme(next);
  });

  el.btnGoogle.addEventListener('click', handleGoogleOAuth);
  el.tabPhone.addEventListener('click', () => updateAuthMethodUI('phone'));
  el.tabEmail.addEventListener('click', () => updateAuthMethodUI('email'));

  el.panelPhone.addEventListener('submit', handleSendPhoneOtp);
  el.btnOtpVerify.addEventListener('click', handleVerifyOtp);
  el.btnOtpResend.addEventListener('click', handleSendPhoneOtp);
  el.btnOtpChangePhone.addEventListener('click', () => {
    clearInterval(state.otpTimerHandle);
    el.phoneOtpStage.hidden = true;
    el.phoneEntryStage.hidden = false;
    el.inputPhone.focus();
  });

  el.panelEmail.addEventListener('submit', handleEmailAuth);
  el.inputPassword.addEventListener('input', updatePasswordStrengthUI);
  el.btnTogglePw.addEventListener('click', () => {
    const isPw = el.inputPassword.type === 'password';
    el.inputPassword.type = isPw ? 'text' : 'password';
    el.btnTogglePw.setAttribute('aria-label', isPw ? 'Hide password' : 'Show password');
  });

  el.btnSwitchAuthMode.addEventListener('click', () => {
    state.authMode = state.authMode === 'login' ? 'register' : 'login';
    clearAlert();
    updateAuthModeUI();
  });

  el.btnOpenInvite.addEventListener('click', () => {
    state.inviteReturnView = 'auth';
    showView('invite');
    el.inviteDigits[0].focus();
  });

  el.btnClearInvite.addEventListener('click', () => {
    sessionStorage.removeItem(STORAGE_KEYS.PENDING_INVITE);
    updatePendingInviteBanner();
  });

  el.pathCards.forEach((card) => {
    card.addEventListener('click', () => handleChoosePath(card.dataset.path));
  });

  el.btnStep2Signout.addEventListener('click', async () => {
    await supabase.auth.signOut();
    state.session = null;
    state.authMode = 'login';
    updateAuthModeUI();
    showView('auth');
  });

  el.btnStep3OrgBack.addEventListener('click', () => showView('step2'));
  el.inputBranchName.addEventListener('input', () => {
    el.inputBranchName.dataset.touched = '1';
  });
  el.formCreateOrg.addEventListener('submit', handleCreateOrganization);

  el.btnInviteBack.addEventListener('click', () => showView(state.inviteReturnView));
  el.btnToggleInviteMode.addEventListener('click', () => {
    state.inviteInputMode = state.inviteInputMode === 'code' ? 'token' : 'code';
    el.errInvite.textContent = '';
    updateInviteViewCopy();
  });
  el.formJoinInvite.addEventListener('submit', handleInviteSubmit);

  bindSixDigitInputs(el.otpDigits, handleVerifyOtp);
  bindSixDigitInputs(el.inviteDigits);

  // --- Bootstrap: Read URL ?invite=XXXX, Apply Preferences & Detect Existing/OAuth Session ---
  const urlParams = new URLSearchParams(window.location.search);
  const urlInvite = urlParams.get('invite') || urlParams.get('code');
  if (urlInvite) {
    sessionStorage.setItem(STORAGE_KEYS.PENDING_INVITE, urlInvite.trim());
    urlParams.delete('invite');
    urlParams.delete('code');
    const cleanUrl = window.location.pathname + (urlParams.toString() ? `?${urlParams}` : '') + window.location.hash;
    window.history.replaceState({}, '', cleanUrl);
  }

  applyTheme(state.theme);
  applyTranslations();
  updatePendingInviteBanner();

  supabase.auth.getSession().then(({ data }) => {
    if (data?.session) {
      handleAuthenticatedSession(data.session);
    } else {
      showView('auth');
    }
  });

  const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session && !state.session) {
      handleAuthenticatedSession(session);
    }
    if (event === 'SIGNED_OUT') {
      state.session = null;
      showView('auth');
    }
  });

  return {
    destroy: () => authListener?.subscription?.unsubscribe(),
    setLanguage: (lang) => {
      state.lang = lang;
      localStorage.setItem(STORAGE_KEYS.LANG, lang);
      applyTranslations();
    },
    setTheme: applyTheme,
  };
}

function resolveSupabaseClient(options) {
  if (options.supabaseClient) return options.supabaseClient;
  if (window.supabaseClient) return window.supabaseClient;
  if (window.sb) return window.sb;
  if (window.supabase?.createClient && options.supabaseUrl && options.supabaseAnonKey) {
    return window.supabase.createClient(options.supabaseUrl, options.supabaseAnonKey);
  }
  throw new Error(
    'Supabase client not found. Pass { supabaseClient } or expose window.supabaseClient before initializing.'
  );
}

function defaultOnComplete(context) {
  const target = context.mode === 'personal' ? '/market.html' : '/dashboard.html';
  if (window.location.pathname !== target) {
    window.location.assign(target);
  }
}

// ነባሩ ገጽ window.supabaseClient አዘጋጅቶ ከሆነ በራስ-ሰር ማስጀመር
if (typeof window !== 'undefined' && (window.supabaseClient || window.sb)) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initProgressiveAuth());
  } else {
    initProgressiveAuth();
  }
}
