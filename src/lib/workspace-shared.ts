/** Dipakai di klien dan server: tanpa dependensi server. */

/** Cookie workspace yang sedang dibuka Admin. Operator selalu memakai workspace akunnya. */
export const WORKSPACE_COOKIE = 'lapaq_workspace';

export const WORKSPACE_LABELS = {
  SUPPORT: 'Support',
  OUTREACH: 'Outreach',
} as const;

export type WorkspaceId = keyof typeof WORKSPACE_LABELS;

/** Halaman yang hanya ada di satu workspace. Halaman lain (Inbox, Broadcast, Template, dll.) ada di keduanya. */
export const WORKSPACE_ONLY_PAGES: Record<string, WorkspaceId> = {
  '/issues': 'SUPPORT',
  '/merchants': 'SUPPORT',
  '/outreach': 'OUTREACH',
  '/funnel': 'OUTREACH',
  '/reachout-guide': 'OUTREACH',
};

export function pageWorkspace(pathname: string): WorkspaceId | null {
  for (const [prefix, ws] of Object.entries(WORKSPACE_ONLY_PAGES)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return ws;
  }
  return null;
}

/**
 * Workspace tempat sebuah konten bantuan (Panduan, Tutorial) relevan. `ALL` dipakai bersama.
 * Pengguna hanya melihat konten workspace yang sedang dibuka, supaya operator Outreach tidak
 * membaca alur Support (Agentic CS, tiket, merchant) dan sebaliknya.
 */
export type ContentScope = WorkspaceId | 'ALL';

export function isContentVisible(scope: ContentScope | undefined, workspace: WorkspaceId): boolean {
  return !scope || scope === 'ALL' || scope === workspace;
}
