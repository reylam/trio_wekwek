import type { UserRole } from '@/types';

export type PortalEntryKey = 'satpol' | 'sudin';

/**
 * Mengembalikan URL halaman login sesuai pilihan peran pada Portal Petugas.
 */
export function resolvePortalLoginPath(portal: PortalEntryKey): string {
  return portal === 'sudin' ? '/login/sudin' : '/login/satpol';
}

/**
 * Memetakan segmen rute portal (`/login/:portal`) ke enum `UserRole` resmi backend.
 */
export function resolvePortalRole(portal: string | undefined): UserRole | null {
  if (!portal) return null;
  const normalized = portal.trim().toLowerCase();
  if (normalized === 'satpol') return 'SATPOL_PP';
  if (normalized === 'sudin') return 'DINAS_UMKM';
  return null;
}

/**
 * Mengarahkan user yang berhasil login ke dashboard sesuai perannya.
 */
export function resolvePostLoginPath(role: UserRole): string {
  return role === 'SATPOL_PP' ? '/satpol/cctv' : '/dinas/dashboard';
}

/**
 * Mengembalikan rute halaman login spesifik sesuai peran saat keluar atau sesi berakhir.
 */
export function resolveRoleLoginPath(role: UserRole | string | null | undefined): string {
  if (role === 'SATPOL_PP') return '/login/satpol';
  if (role === 'DINAS_UMKM') return '/login/sudin';
  return '/login';
}

/**
 * Menyaring daftar akun demo agar hanya menampilkan akun yang sesuai dengan portal peran aktif.
 */
export function filterDemoAccountsByRole<T extends { role: UserRole }>(
  accounts: readonly T[],
  role: UserRole,
): T[] {
  return accounts.filter((account) => account.role === role);
}

/**
 * Mengonversi demoKey kota publik (`satpol-<kode>`) menjadi kunci sesuai peran portal (`satpol-<kode>` atau `dinas-<kode>`).
 */
export function resolveExtraCityDemoKey(satpolDemoKey: string, role: UserRole): string {
  const code = satpolDemoKey.trim().replace(/^(?:satpol|dinas)-/, '');
  return role === 'DINAS_UMKM' ? `dinas-${code}` : `satpol-${code}`;
}
