import { ApiError } from './apiClient';
import type {
  AuthUserDto,
  CapacityStatus,
  RelocationReplanSuggestion,
  SiteCapacityMetrics,
} from '../types';

export function computeSiteCapacityMetrics(
  maxCapacity: number,
  occupiedCapacity: number,
  pendingCapacity = 0,
): SiteCapacityMetrics {
  const safeMax = Math.max(1, Math.trunc(maxCapacity));
  const safeOcc = Math.max(0, Math.trunc(occupiedCapacity));
  const safePending = Math.max(0, Math.trunc(pendingCapacity));
  const availableCapacity = Math.max(0, safeMax - safeOcc);
  const effectiveAvailableCapacity = Math.max(0, safeMax - safeOcc - safePending);
  const occupancyPercent = Math.min(100, Math.round((safeOcc / safeMax) * 100));
  const capacityStatus: CapacityStatus =
    availableCapacity === 0
      ? 'FULL'
      : occupancyPercent >= 80
        ? 'NEAR_FULL'
        : 'AVAILABLE';

  return {
    maxCapacity: safeMax,
    occupiedCapacity: safeOcc,
    pendingCapacity: safePending,
    availableCapacity,
    effectiveAvailableCapacity,
    occupancyPercent,
    capacityStatus,
  };
}

export function extractCapacityReplan(error: unknown): RelocationReplanSuggestion | null {
  if (!(error instanceof ApiError) || error.code !== 'CAPACITY_EXCEEDED') {
    return null;
  }
  const replan = error.meta?.replan;
  if (!replan || typeof replan !== 'object') {
    return null;
  }
  const candidate = replan as Partial<RelocationReplanSuggestion>;
  if (
    typeof candidate.relocationMatchStatus !== 'string' ||
    typeof candidate.unaccommodatedPklCount !== 'number' ||
    !Array.isArray(candidate.allocations) ||
    !Array.isArray(candidate.skippedFullSites)
  ) {
    return null;
  }
  return candidate as RelocationReplanSuggestion;
}

export function isDistrictAllowedForUser(
  user: Pick<AuthUserDto, 'role' | 'team'>,
  district: string | null | undefined,
): boolean {
  const assigned = user.team?.assignedDistricts ?? [];
  if (user.role !== 'SATPOL_PP' || assigned.length === 0) {
    return true;
  }
  const target = district?.trim().toLowerCase();
  if (!target) {
    return false;
  }
  return assigned.some((d) => d.trim().toLowerCase() === target);
}

export interface UserScopeInput {
  id: string;
  role: AuthUserDto['role'];
  region: { id: string };
  team: { id: string } | null;
}

/**
 * Menghasilkan kunci scope cache unik per kota, role, regu patroli, dan user ID
 * agar pergantian akun di kota yang sama (mis. Tim Tanah Abang -> Tim Menteng) tidak saling membocorkan cache.
 */
export function getUserScopeKey(
  user: UserScopeInput | null | undefined,
): string {
  if (!user) {
    return 'anonymous';
  }
  return `${user.region.id}:${user.role}:${user.team?.id ?? 'city'}:${user.id}`;
}
