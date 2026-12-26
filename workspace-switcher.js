/**
 * Unified Workspace & Multi-Account Switcher Engine
 * Zero Data Bleed: Scoped Offline Queue + Realtime Cleanup + Secure Multi-Account Vault
 */

const KEYS = {
  VAULT: 'app_multi_account_vault_v1',
  ACTIVE_USER: 'app_active_user_id',
  ACTIVE_ORG: 'app_active_org_id',
  OFFLINE_PREFIX: 'offline_queue::',
  CACHE_PREFIX: 'app_cache::',
};

const ROLE_LABELS_AM = {
  owner: 'ባለቤት',
  admin: 'አስተዳዳሪ',
  manager: 'ማኔጀር',
  staff: 'ሠራተኛ',
  viewer: 'ተመልካች',
};

const AVATAR_PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#15803d'];

function colorFromId(id = '') {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/* ==========================================================================
   1. SCOPED OFFLINE QUEUE (Prevents Org A offline data syncing into Org B)
   ========================================================================== */
export const ScopedOfflineQueue = {
  _key(userId, orgId) {
    return `${KEYS.OFFLINE_PREFIX}${userId || 'anon'}::${orgId || 'personal'}`;
  },

  enqueue(userId, orgId, action) {
    const key = this._key(userId, orgId);
    const items = this.list(userId, orgId);
    const entry = {
      id: (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random()}`,
      user_id: userId,
      organization_id: orgId,
      created_at: new Date().toISOString(),
      ...action,
    };
    items.push(entry);
    localStorage.setItem(key, JSON.stringify(items));
    return entry;
  },

  list(userId, orgId) {
    try {
      const raw = localStorage.getItem(this._key(userId, orgId));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  remove(userId, orgId, entryId) {
    const key = this._key(userId, orgId);
    const remaining = this.list(userId, orgId).filter((i) => i.id !== entryId);
    localStorage.setItem(key, JSON.stringify(remaining));
  },

  clearScope(userId, orgId) {
    localStorage.removeItem(this._key(userId, orgId));
  },

  count(userId, orgId) {
    return this.list(userId, orgId).length;
  },
};

/* ==========================================================================
   2. MULTI-ACCOUNT VAULT (Telegram-Style Account Session Storage)
   ========================================================================== */
export const AccountVault = {
  readAll() {
    try {
      const raw = localStorage.getItem(KEYS.VAULT);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  writeAll(accounts) {
    localStorage.setItem(KEYS.VAULT, JSON.stringify(accounts));
  },

  upsertFromSession(session, extra = {}) {
    if (!session?.user?.id || !session.access_token || !session.refresh_token) return;
    const user = session.user;
    const list = this.readAll();
    const idx = list.findIndex((a) => a.user_id === user.id);

    const record = {
      user_id: user.id,
      email: user.email || '',
      phone: user.phone || user.user_metadata?.phone || '',
      full_name:
        extra.full_name ||
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        (user.email ? user.email.split('@')[0] : 'Account'),
      avatar_url: extra.avatar_url || user.user_metadata?.avatar_url || '',
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: session.expires_at || null,
      last_org_id: extra.last_org_id ?? (idx >= 0 ? list[idx].last_org_id : null),
      updated_at: Date.now(),
    };

    if (idx >= 0) {
      list[idx] = { ...list[idx], ...record };
    } else {
      list.push(record);
    }
    this.writeAll(list);
    localStorage.setItem(KEYS.ACTIVE_USER, user.id);
  },

  updateLastOrg(userId, orgId) {
    const list = this.readAll();
    const target = list.find((a) => a.user_id === userId);
    if (target) {
      target.last_org_id = orgId;
      target.updated_at = Date.now();
      this.writeAll(list);
    }
  },

  remove(userId) {
    const next = this.readAll().filter((a) => a.user_id !== userId);
    this.writeAll(next);
    return next;
  },

  clear() {
    localStorage.removeItem(KEYS.VAULT);
    localStorage.removeItem(KEYS.ACTIVE_USER);
    localStorage.removeItem(KEYS.ACTIVE_ORG);
  },
};

/* ==========================================================================
   3. WORKSPACE & MULTI-ACCOUNT SWITCHER CONTROLLER
   ========================================================================== */
export function initWorkspaceSwitcher({
  supabase,
  mountEl,
  unreadCounts = {},
  onContextSwitch,
  onClearMemoryCache,
  onAddAccount,
  onReauthRequired,
  onAllSignedOut,
}) {
  if (!supabase || !mountEl) {
    throw new Error('initWorkspaceSwitcher requires { supabase, mountEl }.');
  }

  const state = {
    activeUserId: null,
    activeOrgId: localStorage.getItem(KEYS.ACTIVE_ORG) || null,
    workspaces: [],
    accounts: [],
    isOpen: false,
    sheetView: 'main', // 'main' | 'create_org' | 'join_org' | 'signout_confirm'
    unreadCounts: { ...unreadCounts },
  };

  // --- Inject Trigger + Sheet + Skeleton DOM ---
  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'ws-trigger';
  triggerBtn.setAttribute('aria-haspopup', 'dialog');
  triggerBtn.setAttribute('aria-expanded', 'false');
  mountEl.innerHTML = '';
  mountEl.appendChild(triggerBtn);

  const backdrop = document.createElement('div');
  backdrop.className = 'ws-backdrop';
  backdrop.innerHTML = `
    <div class="ws-sheet" role="dialog" aria-modal="true" aria-label="Workspace and Account Switcher">
      <div class="ws-handle" aria-hidden="true"></div>
      <div class="ws-sheet-header">
        <h2 class="ws-sheet-title" id="ws-sheet-title">ድርጅቶች እና አካውንቶች</h2>
        <button type="button" class="ws-close-btn" id="ws-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="ws-sheet-body" id="ws-sheet-body"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const skeleton = document.createElement('div');
  skeleton.className = 'ws-switch-skeleton';
  skeleton.innerHTML = `
    <div class="ws-skel-bar" aria-hidden="true"></div>
    <div id="ws-skel-label" style="font-size:0.875rem;font-weight:600;color:var(--ws-text-secondary);">ድርጅት በመቀየር ላይ...</div>
  `;
  document.body.appendChild(skeleton);

  const sheetTitleEl = backdrop.querySelector('#ws-sheet-title');
  const sheetBodyEl = backdrop.querySelector('#ws-sheet-body');
  const closeBtn = backdrop.querySelector('#ws-close-btn');
  const skelLabelEl = skeleton.querySelector('#ws-skel-label');

  // --- Core Clean Context Switch ---
  async function unsubscribeAllAndPurgeCache() {
    if (typeof supabase.removeAllChannels === 'function') {
      try {
        await supabase.removeAllChannels();
      } catch (_) {
        // Proceed with cleanup even if socket already closed
      }
    }
    // Clear UI/data caches prefixed with CACHE_PREFIX
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith(KEYS.CACHE_PREFIX)) localStorage.removeItem(k);
    });
    if (typeof onClearMemoryCache === 'function') {
      await onClearMemoryCache();
    }
  }

  function showSkeleton(label) {
    skelLabelEl.textContent = label || 'ድርጅት በመቀየር ላይ...';
    skeleton.classList.add('is-visible');
  }

  function hideSkeleton() {
    skeleton.classList.remove('is-visible');
  }

  async function refreshState() {
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    if (session?.user) {
      state.activeUserId = session.user.id;
      AccountVault.upsertFromSession(session, { last_org_id: state.activeOrgId });
    }
    state.accounts = AccountVault.readAll();

    if (session?.user) {
      const { data } = await supabase.rpc('get_my_workspaces');
      state.workspaces = Array.isArray(data) ? data : [];
      if (state.workspaces.length > 0 && !state.workspaces.some((w) => w.organization_id === state.activeOrgId)) {
        const activeWs = state.workspaces.find((w) => w.is_active) || state.workspaces[0];
        state.activeOrgId = activeWs.organization_id;
        localStorage.setItem(KEYS.ACTIVE_ORG, state.activeOrgId);
        AccountVault.updateLastOrg(state.activeUserId, state.activeOrgId);
      }
    } else {
      state.workspaces = [];
    }

    renderTrigger();
    if (state.isOpen) renderSheetBody();
  }

  async function switchOrganization(targetOrgId) {
    if (!targetOrgId || targetOrgId === state.activeOrgId) {
      closeSheet();
      return;
    }

    const targetWs = state.workspaces.find((w) => w.organization_id === targetOrgId);
    closeSheet();
    showSkeleton(`${targetWs?.name || 'ድርጅት'} በመጫን ላይ...`);

    try {
      // 1) Purge old org Realtime & caches
      await unsubscribeAllAndPurgeCache();

      // 2) Switch org server-side (validates active membership)
      const { data, error } = await supabase.rpc('switch_active_organization', {
        p_target_org_id: targetOrgId,
      });
      if (error) throw error;

      // 3) Persist new active context
      state.activeOrgId = targetOrgId;
      localStorage.setItem(KEYS.ACTIVE_ORG, targetOrgId);
      if (state.activeUserId) {
        AccountVault.updateLastOrg(state.activeUserId, targetOrgId);
      }

      // 4) Notify host app to reload branches/dashboard/warehouse/brand
      if (typeof onContextSwitch === 'function') {
        await onContextSwitch({
          userId: state.activeUserId,
          activeOrgId: targetOrgId,
          organization: data?.organization || targetWs,
          membership: data?.membership,
          accessibleBranches: data?.accessible_branches || [],
          pendingOfflineCount: ScopedOfflineQueue.count(state.activeUserId, targetOrgId),
        });
      }

      await refreshState();
    } catch (err) {
      alert(err?.message || 'ድርጅት መቀየር አልተቻለም።');
    } finally {
      hideSkeleton();
    }
  }

  async function switchAccount(targetUserId) {
    if (!targetUserId || targetUserId === state.activeUserId) {
      closeSheet();
      return;
    }

    const account = AccountVault.readAll().find((a) => a.user_id === targetUserId);
    if (!account) return;

    closeSheet();
    showSkeleton(`${account.full_name} አካውንት በመክፈት ላይ...`);

    try {
      await unsubscribeAllAndPurgeCache();

      const { data, error } = await supabase.auth.setSession({
        access_token: account.access_token,
        refresh_token: account.refresh_token,
      });

      if (error || !data?.session) {
        // Token expired -> graceful re-authenticate prompt without wiping other accounts
        hideSkeleton();
        if (typeof onReauthRequired === 'function') {
          onReauthRequired(account);
        } else {
          alert(`የ${account.full_name} ክፍለ ጊዜ (Session) አልቋል። እባክዎ እንደገና ይግቡ።`);
        }
        return;
      }

      state.activeUserId = data.session.user.id;
      state.activeOrgId = account.last_org_id || null;
      AccountVault.upsertFromSession(data.session, { last_org_id: state.activeOrgId });
      await refreshState();

      if (typeof onContextSwitch === 'function') {
        await onContextSwitch({
          userId: state.activeUserId,
          activeOrgId: state.activeOrgId,
          organization: state.workspaces.find((w) => w.organization_id === state.activeOrgId) || null,
          pendingOfflineCount: ScopedOfflineQueue.count(state.activeUserId, state.activeOrgId),
        });
      }
    } catch (err) {
      if (typeof onReauthRequired === 'function') onReauthRequired(account);
    } finally {
      hideSkeleton();
    }
  }

  async function signOutCurrentAccount() {
    const outgoingUserId = state.activeUserId;
    closeSheet();
    showSkeleton('በመውጣት ላይ...');
    try {
      await unsubscribeAllAndPurgeCache();
      await supabase.auth.signOut({ scope: 'local' });
      const remaining = AccountVault.remove(outgoingUserId);
      state.accounts = remaining;

      if (remaining.length > 0) {
        state.activeUserId = null;
        await switchAccount(remaining[0].user_id);
      } else {
        AccountVault.clear();
        state.activeUserId = null;
        state.activeOrgId = null;
        state.workspaces = [];
        if (typeof onAllSignedOut === 'function') onAllSignedOut();
      }
    } finally {
      hideSkeleton();
    }
  }

  async function signOutAllAccounts() {
    closeSheet();
    showSkeleton('ከሁሉም አካውንቶች በመውጣት ላይ...');
    try {
      await unsubscribeAllAndPurgeCache();
      await supabase.auth.signOut({ scope: 'global' });
      AccountVault.clear();
      state.accounts = [];
      state.workspaces = [];
      state.activeUserId = null;
      state.activeOrgId = null;
      if (typeof onAllSignedOut === 'function') onAllSignedOut();
    } finally {
      hideSkeleton();
    }
  }

  // --- Rendering ---
  function renderTrigger() {
    const activeWs = state.workspaces.find((w) => w.organization_id === state.activeOrgId) || state.workspaces[0];
    const activeAcc = state.accounts.find((a) => a.user_id === state.activeUserId);

    const displayName = activeWs ? activeWs.name : (activeAcc?.full_name || 'Workspace');
    const displaySub = activeWs ? (ROLE_LABELS_AM[activeWs.role] || activeWs.role) : 'የግል አካውንት';
    const bgColor = colorFromId(activeWs?.organization_id || state.activeUserId || 'k');
    const avatarHtml = activeWs?.logo_url
      ? `<img src="${activeWs.logo_url}" alt="" class="ws-avatar" />`
      : `<span class="ws-avatar" style="background:${bgColor}">${initialsOf(displayName)}</span>`;

    triggerBtn.innerHTML = `
      ${avatarHtml}
      <span class="ws-trigger-meta">
        <span class="ws-trigger-name">${escapeHtml(displayName)}</span>
        <span class="ws-trigger-role">${escapeHtml(displaySub)}</span>
      </span>
      <span aria-hidden="true" style="color:var(--ws-text-muted);font-size:0.7rem;">▾</span>
    `;
  }

  function renderSheetBody() {
    if (state.sheetView === 'create_org') {
      sheetTitleEl.textContent = 'አዲስ ድርጅት ጨምር';
      sheetBodyEl.innerHTML = `
        <form class="ws-form" id="ws-form-create">
          <div class="ws-field">
            <label for="ws-org-name">የድርጅት ስም</label>
            <input id="ws-org-name" class="ws-input" required placeholder="ለምሳሌ፦ ኮራ ብረታ ብረት 2ኛ ቅርንጫፍ" />
          </div>
          <div class="ws-field">
            <label for="ws-org-industry">የሥራ ዘርፍ</label>
            <select id="ws-org-industry" class="ws-select">
              <option value="metal_construction">ብረታ ብረት እና ግንባታ</option>
              <option value="wholesale_retail">ጅምላ እና ችርቻሮ</option>
              <option value="beverages_fmcg">መጠጥ እና ምግብ አቅርቦት</option>
              <option value="pharmacy_medical">ፋርማሲ</option>
              <option value="transport_logistics">ትራንስፖርት</option>
              <option value="general">አጠቃላይ ንግድ</option>
            </select>
          </div>
          <div class="ws-field">
            <label for="ws-org-branch">ዋና ቅርንጫፍ</label>
            <input id="ws-org-branch" class="ws-input" value="ዋና ቅርንጫፍ" />
          </div>
          <div class="ws-error" id="ws-form-err"></div>
          <button type="submit" class="ws-primary-btn">በ30 ሰከንድ ክፈት</button>
          <button type="button" class="ws-action-btn" id="ws-back-main">ተመለስ</button>
        </form>
      `;
      sheetBodyEl.querySelector('#ws-back-main').onclick = () => { state.sheetView = 'main'; renderSheetBody(); };
      sheetBodyEl.querySelector('#ws-form-create').onsubmit = async (e) => {
        e.preventDefault();
        const name = sheetBodyEl.querySelector('#ws-org-name').value.trim();
        const industry = sheetBodyEl.querySelector('#ws-org-industry').value;
        const branch = sheetBodyEl.querySelector('#ws-org-branch').value.trim() || 'ዋና ቅርንጫፍ';
        const errEl = sheetBodyEl.querySelector('#ws-form-err');
        if (name.length < 2) {
          errEl.textContent = 'የድርጅት ስም ቢያንስ 2 ፊደል መሆን አለበት።';
          return;
        }
        try {
          const { data, error } = await supabase.rpc('create_organization_workspace', {
            p_name: name,
            p_industry_type: industry,
            p_currency: 'ETB',
            p_default_branch_name: branch,
          });
          if (error) throw error;
          state.sheetView = 'main';
          await refreshState();
          await switchOrganization(data.organization.id);
        } catch (err) {
          errEl.textContent = err?.message || 'ድርጅት መፍጠር አልተቻለም።';
        }
      };
      return;
    }

    if (state.sheetView === 'join_org') {
      sheetTitleEl.textContent = 'በግብዣ ኮድ ተቀላቀል';
      sheetBodyEl.innerHTML = `
        <form class="ws-form" id="ws-form-join">
          <div class="ws-field">
            <label for="ws-invite-code">ባለ 6-አሃዝ ኮድ ወይም Token</label>
            <input id="ws-invite-code" class="ws-input" inputmode="numeric" required placeholder="ለምሳሌ፦ 482910" />
          </div>
          <div class="ws-error" id="ws-join-err"></div>
          <button type="submit" class="ws-primary-btn">ድርጅቱን ተቀላቀል</button>
          <button type="button" class="ws-action-btn" id="ws-back-main">ተመለስ</button>
        </form>
      `;
      sheetBodyEl.querySelector('#ws-back-main').onclick = () => { state.sheetView = 'main'; renderSheetBody(); };
      sheetBodyEl.querySelector('#ws-form-join').onsubmit = async (e) => {
        e.preventDefault();
        const code = sheetBodyEl.querySelector('#ws-invite-code').value.trim();
        const errEl = sheetBodyEl.querySelector('#ws-join-err');
        try {
          const { data, error } = await supabase.rpc('join_organization_by_code', { p_invite_code: code });
          if (error) throw error;
          state.sheetView = 'main';
          await refreshState();
          await switchOrganization(data.organization.id);
        } catch (err) {
          errEl.textContent = err?.message || 'የግብዣ ኮዱ አልተገኘም።';
        }
      };
      return;
    }

    if (state.sheetView === 'signout_confirm') {
      sheetTitleEl.textContent = 'መውጫ አማራጮች';
      sheetBodyEl.innerHTML = `
        <div class="ws-list">
          <button type="button" class="ws-action-btn is-danger" id="ws-so-this">ይህን አካውንት ብቻ ውጣ (Sign out this account)</button>
          <button type="button" class="ws-action-btn is-danger" id="ws-so-all">ከሁሉም አካውንቶች ውጣ (Sign out all accounts)</button>
          <button type="button" class="ws-action-btn" id="ws-back-main">ሰርዝ</button>
        </div>
      `;
      sheetBodyEl.querySelector('#ws-so-this').onclick = signOutCurrentAccount;
      sheetBodyEl.querySelector('#ws-so-all').onclick = signOutAllAccounts;
      sheetBodyEl.querySelector('#ws-back-main').onclick = () => { state.sheetView = 'main'; renderSheetBody(); };
      return;
    }

    // MAIN VIEW
    sheetTitleEl.textContent = 'ድርጅቶች እና አካውንቶች';

    const orgItemsHtml = state.workspaces.length
      ? state.workspaces.map((ws) => {
          const isActive = ws.organization_id === state.activeOrgId;
          const unread = Number(state.unreadCounts[ws.organization_id] || 0);
          const pendingOffline = ScopedOfflineQueue.count(state.activeUserId, ws.organization_id);
          const avatar = ws.logo_url
            ? `<img src="${ws.logo_url}" alt="" class="ws-avatar" />`
            : `<span class="ws-avatar" style="background:${colorFromId(ws.organization_id)}">${initialsOf(ws.name)}</span>`;
          return `
            <button type="button" class="ws-item ${isActive ? 'is-active' : ''}" data-switch-org="${ws.organization_id}">
              ${avatar}
              <span class="ws-item-body">
                <span class="ws-item-title">${escapeHtml(ws.name)}</span>
                <span class="ws-item-sub">
                  <span>${escapeHtml(ROLE_LABELS_AM[ws.role] || ws.role)}</span>
                  ${pendingOffline > 0 ? `<span class="ws-offline-pill">Offline: ${pendingOffline}</span>` : ''}
                </span>
              </span>
              ${unread > 0 ? `<span class="ws-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
              <span class="ws-check" aria-hidden="true">${isActive ? '✓' : ''}</span>
            </button>
          `;
        }).join('')
      : `<div style="padding:10px 8px;font-size:0.84rem;color:var(--ws-text-muted);">ገና ድርጅት አልከፈቱም። ከታች አዲስ ይፍጠሩ ወይም በግብዣ ኮድ ይቀላቀሉ።</div>`;

    const accountItemsHtml = state.accounts.map((acc) => {
      const isActive = acc.user_id === state.activeUserId;
      const avatar = acc.avatar_url
        ? `<img src="${acc.avatar_url}" alt="" class="ws-avatar is-round" />`
        : `<span class="ws-avatar is-round" style="background:${colorFromId(acc.user_id)}">${initialsOf(acc.full_name)}</span>`;
      const subtitle = acc.email || acc.phone || '';
      return `
        <button type="button" class="ws-item ${isActive ? 'is-active' : ''}" data-switch-acc="${acc.user_id}">
          ${avatar}
          <span class="ws-item-body">
            <span class="ws-item-title">${escapeHtml(acc.full_name)}</span>
            <span class="ws-item-sub">${escapeHtml(subtitle)}</span>
          </span>
          <span class="ws-check" aria-hidden="true">${isActive ? '✓' : ''}</span>
        </button>
      `;
    }).join('');

    sheetBodyEl.innerHTML = `
      <div>
        <div class="ws-section-label"><span>የእኔ ድርጅቶች (My Organizations)</span><span>${state.workspaces.length}</span></div>
        <div class="ws-list">${orgItemsHtml}</div>
      </div>

      <div class="ws-action-row">
        <button type="button" class="ws-action-btn" id="ws-btn-create">+ አዲስ ድርጅት</button>
        <button type="button" class="ws-action-btn" id="ws-btn-join">+ በኮድ ተቀላቀል</button>
      </div>

      <div class="ws-divider"></div>

      <div>
        <div class="ws-section-label"><span>የተቀመጡ አካውንቶች (Accounts)</span><span>${state.accounts.length}</span></div>
        <div class="ws-list">${accountItemsHtml}</div>
      </div>

      <div class="ws-action-row">
        <button type="button" class="ws-action-btn" id="ws-btn-add-acc">+ አካውንት ጨምር</button>
        <button type="button" class="ws-action-btn is-danger" id="ws-btn-signout">ውጣ (Sign Out)</button>
      </div>
    `;

    sheetBodyEl.querySelectorAll('[data-switch-org]').forEach((btn) => {
      btn.onclick = () => switchOrganization(btn.getAttribute('data-switch-org'));
    });
    sheetBodyEl.querySelectorAll('[data-switch-acc]').forEach((btn) => {
      btn.onclick = () => switchAccount(btn.getAttribute('data-switch-acc'));
    });
    sheetBodyEl.querySelector('#ws-btn-create').onclick = () => { state.sheetView = 'create_org'; renderSheetBody(); };
    sheetBodyEl.querySelector('#ws-btn-join').onclick = () => { state.sheetView = 'join_org'; renderSheetBody(); };
    sheetBodyEl.querySelector('#ws-btn-add-acc').onclick = () => {
      closeSheet();
      if (typeof onAddAccount === 'function') onAddAccount();
    };
    sheetBodyEl.querySelector('#ws-btn-signout').onclick = () => { state.sheetView = 'signout_confirm'; renderSheetBody(); };
  }

  function openSheet() {
    state.isOpen = true;
    state.sheetView = 'main';
    renderSheetBody();
    backdrop.classList.add('is-open');
    triggerBtn.setAttribute('aria-expanded', 'true');
  }

  function closeSheet() {
    state.isOpen = false;
    backdrop.classList.remove('is-open');
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  triggerBtn.addEventListener('click', openSheet);
  closeBtn.addEventListener('click', closeSheet);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.isOpen) closeSheet(); });

  // Initial load
  refreshState();

  return {
    open: openSheet,
    close: closeSheet,
    refresh: refreshState,
    switchOrganization,
    switchAccount,
    setUnreadCounts: (counts) => {
      state.unreadCounts = { ...state.unreadCounts, ...counts };
      if (state.isOpen && state.sheetView === 'main') renderSheetBody();
    },
    offlineQueue: ScopedOfflineQueue,
  };
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}
