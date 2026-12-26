Import { createClient, SupabaseClient } from '@supabase/supabase-js';

let activeOrgId: string | null = null;

// Active Organization Header በእያንዳንዱ Request ላይ በራስ-ሰር የሚልክ Client
export function createScopedSupabaseClient(url: string, anonKey: string): SupabaseClient {
  return createClient(url, anonKey, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (activeOrgId) {
          headers.set('x-organization-id', activeOrgId);
        }
        return fetch(input, { ...init, headers });
      },
    },
  });
}

// 1. አዲስ ድርጅት መፍጠር (Atomic Onboarding)
export async function createWorkspace(supabase: SupabaseClient, payload: {
  name: string;
  industryType: string;
  currency?: string;
  defaultBranchName?: string;
}) {
  const { data, error } = await supabase.rpc('create_organization_workspace', {
    p_name: payload.name,
    p_industry_type: payload.industryType,
    p_currency: payload.currency ?? 'ETB',
    p_default_branch_name: payload.defaultBranchName ?? 'Main Branch',
  });
  if (error) throw error;

  activeOrgId = data.organization.id;
  return data;
}

// 2. በ6-አሃዝ ኮድ ወይም በሊንክ Token መቀላቀል
export async function joinWorkspaceByCode(supabase: SupabaseClient, codeOrToken: string) {
  const { data, error } = await supabase.rpc('join_organization_by_code', {
    p_invite_code: codeOrToken.trim(),
  });
  if (error) throw error;

  activeOrgId = data.organization.id;
  return data;
}

// 3. ከድርጅት A ወደ ድርጅት B መቀየር + Client Cache ማጽዳት
export async function switchWorkspace(
  supabase: SupabaseClient,
  targetOrgId: string,
  clearLocalCaches: () => void | Promise<void>
) {
  const { data, error } = await supabase.rpc('switch_active_organization', {
    p_target_org_id: targetOrgId,
  });
  if (error) throw error;

  // የድሮውን ድርጅት IndexedDB / React Query / Zustand state ሙሉ በሙሉ ማጽዳት
  activeOrgId = targetOrgId;
  await clearLocalCaches();

  return data;
}
