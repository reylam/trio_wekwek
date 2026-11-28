import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from './apiClient.ts';
import {
  computeSiteCapacityMetrics,
  extractCapacityReplan,
  getUserScopeKey,
  isDistrictAllowedForUser,
} from './capacityHelpers.ts';

test('getUserScopeKey memisahkan cache antar tim Satpol PP maupun Sudin di kota yang sama', () => {
  const tanahAbang = {
    id: 'user-alpha',
    role: 'SATPOL_PP' as const,
    region: { id: 'reg-jkp' },
    team: { id: 'team-alpha' },
  };
  const mentengGambir = {
    id: 'user-bravo',
    role: 'SATPOL_PP' as const,
    region: { id: 'reg-jkp' },
    team: { id: 'team-bravo' },
  };
  const sudinJakpus = {
    id: 'user-sudin',
    role: 'DINAS_UMKM' as const,
    region: { id: 'reg-jkp' },
    team: null,
  };

  assert.notEqual(getUserScopeKey(tanahAbang), getUserScopeKey(mentengGambir));
  assert.notEqual(getUserScopeKey(tanahAbang), getUserScopeKey(sudinJakpus));
  assert.equal(getUserScopeKey(tanahAbang), getUserScopeKey({ ...tanahAbang }));

  // Edge / fallback cases
  assert.equal(getUserScopeKey(null), 'anonymous');
  assert.equal(getUserScopeKey(undefined), 'anonymous');
});

test('computeSiteCapacityMetrics menghitung status AVAILABLE, NEAR_FULL, FULL, dan edge bounds', () => {
  const avail = computeSiteCapacityMetrics(25, 10, 2);
  assert.deepEqual(avail, {
    maxCapacity: 25,
    occupiedCapacity: 10,
    pendingCapacity: 2,
    availableCapacity: 15,
    effectiveAvailableCapacity: 13,
    occupancyPercent: 40,
    capacityStatus: 'AVAILABLE',
  });

  const nearFull = computeSiteCapacityMetrics(20, 16, 1);
  assert.equal(nearFull.occupancyPercent, 80);
  assert.equal(nearFull.capacityStatus, 'NEAR_FULL');
  assert.equal(nearFull.effectiveAvailableCapacity, 3);

  const full = computeSiteCapacityMetrics(15, 15, 0);
  assert.equal(full.availableCapacity, 0);
  assert.equal(full.occupancyPercent, 100);
  assert.equal(full.capacityStatus, 'FULL');

  // Edge cases: maxCapacity <= 0 & occupiedCapacity > maxCapacity
  const clamped = computeSiteCapacityMetrics(0, 8, -3);
  assert.equal(clamped.maxCapacity, 1);
  assert.equal(clamped.availableCapacity, 0);
  assert.equal(clamped.pendingCapacity, 0);
  assert.equal(clamped.occupancyPercent, 100);
  assert.equal(clamped.capacityStatus, 'FULL');
});

test('extractCapacityReplan mem-parse error 409 CAPACITY_EXCEEDED dan menolak error lain', () => {
  const replanPayload = {
    recommendedRelocationSiteId: 'site-mid',
    relocationMatchStatus: 'FALLBACK_AVAILABLE',
    unaccommodatedPklCount: 0,
    allocations: [
      {
        relocationSiteId: 'site-mid',
        relocationSiteName: 'Sentra Kebon Kacang',
        allocatedCount: 4,
        rankOrder: 1,
        distanceMeters: 850,
        distanceLabel: '850 m',
      },
    ],
    skippedFullSites: [
      {
        id: 'site-near',
        name: 'Thamrin City',
        distanceMeters: 420,
        effectiveAvailableCapacity: 3,
      },
    ],
  };

  const validErr = new ApiError(
    409,
    'CAPACITY_EXCEEDED',
    'Kapasitas tidak mencukupi.',
    undefined,
    false,
    { replan: replanPayload },
  );
  assert.deepEqual(extractCapacityReplan(validErr), replanPayload);

  // Failure/edge cases
  assert.equal(
    extractCapacityReplan(new ApiError(409, 'REPORT_STATUS_CONFLICT', 'Konflik status')),
    null,
  );
  assert.equal(
    extractCapacityReplan(
      new ApiError(409, 'CAPACITY_EXCEEDED', 'Tanpa meta replan', undefined, false, {}),
    ),
    null,
  );
  assert.equal(extractCapacityReplan(new Error('Generic error')), null);
});

test('isDistrictAllowedForUser menegakkan hard-lock kecamatan Satpol PP dan bypass untuk kota penuh / Sudin', () => {
  const lockedSatpol = {
    role: 'SATPOL_PP' as const,
    team: {
      id: 'team-1',
      code: 'jkp-tanah-abang',
      name: 'Tim Alpha — Kec. Tanah Abang',
      assignedDistricts: ['Tanah Abang'],
    },
  };
  assert.equal(isDistrictAllowedForUser(lockedSatpol, 'tanah abang'), true);
  assert.equal(isDistrictAllowedForUser(lockedSatpol, 'Gambir'), false);
  assert.equal(isDistrictAllowedForUser(lockedSatpol, null), false);

  const fallbackSatpol = { role: 'SATPOL_PP' as const, team: null };
  assert.equal(isDistrictAllowedForUser(fallbackSatpol, 'Gambir'), true);
  assert.equal(isDistrictAllowedForUser(fallbackSatpol, null), true);

  const dinas = { role: 'DINAS_UMKM' as const, team: null };
  assert.equal(isDistrictAllowedForUser(dinas, null), true);
});
