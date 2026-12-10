import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterDemoAccountsByRole,
  resolveExtraCityDemoKey,
  resolvePortalLoginPath,
  resolvePortalRole,
  resolvePostLoginPath,
  resolveRoleLoginPath,
} from './authRouting';

test('resolvePortalLoginPath and resolvePostLoginPath map Satpol PP and Sudin flows cleanly', () => {
  assert.equal(resolvePortalLoginPath('satpol'), '/login/satpol');
  assert.equal(resolvePortalLoginPath('sudin'), '/login/sudin');

  assert.equal(resolvePostLoginPath('SATPOL_PP'), '/satpol/cctv');
  assert.equal(resolvePostLoginPath('DINAS_UMKM'), '/dinas/dashboard');

  assert.equal(resolvePortalRole('satpol'), 'SATPOL_PP');
  assert.equal(resolvePortalRole('SUDIN'), 'DINAS_UMKM');
});

test('resolveRoleLoginPath directs Satpol PP and Sudin logout directly to role-specific login pages', () => {
  assert.equal(resolveRoleLoginPath('SATPOL_PP'), '/login/satpol');
  assert.equal(resolveRoleLoginPath('DINAS_UMKM'), '/login/sudin');
});

test('resolveRoleLoginPath falls back to /login for missing or unknown roles', () => {
  assert.equal(resolveRoleLoginPath(undefined), '/login');
  assert.equal(resolveRoleLoginPath(null), '/login');
  assert.equal(resolveRoleLoginPath(''), '/login');
  assert.equal(resolveRoleLoginPath('PUBLIC_GUEST'), '/login');
});

test('filterDemoAccountsByRole isolates Satpol PP and Sudin demo accounts without leaking cross-role items', () => {
  const mixed = [
    { demoKey: 'satpol-1', role: 'SATPOL_PP' as const },
    { demoKey: 'dinas-1', role: 'DINAS_UMKM' as const },
    { demoKey: 'satpol-2', role: 'SATPOL_PP' as const },
  ];

  const sudinOnly = filterDemoAccountsByRole(mixed, 'DINAS_UMKM');
  assert.deepEqual(
    sudinOnly.map((a) => a.demoKey),
    ['dinas-1'],
  );

  const satpolOnly = filterDemoAccountsByRole(mixed, 'SATPOL_PP');
  assert.deepEqual(
    satpolOnly.map((a) => a.demoKey),
    ['satpol-1', 'satpol-2'],
  );
});

test('resolvePortalRole and filterDemoAccountsByRole handle invalid portal keys and empty arrays safely', () => {
  assert.equal(resolvePortalRole(undefined), null);
  assert.equal(resolvePortalRole(''), null);
  assert.equal(resolvePortalRole('dishub'), null);
  assert.deepEqual(filterDemoAccountsByRole([], 'DINAS_UMKM'), []);
});

test('resolveExtraCityDemoKey maps extra public cities to satpol-* or dinas-* per active portal role', () => {
  assert.equal(resolveExtraCityDemoKey('satpol-bandung', 'DINAS_UMKM'), 'dinas-bandung');
  assert.equal(resolveExtraCityDemoKey('satpol-jkt-selatan', 'DINAS_UMKM'), 'dinas-jkt-selatan');
  assert.equal(resolveExtraCityDemoKey('satpol-bandung', 'SATPOL_PP'), 'satpol-bandung');
  assert.equal(resolveExtraCityDemoKey('dinas-padang', 'SATPOL_PP'), 'satpol-padang');
});
