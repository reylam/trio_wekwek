import type {
  AuditAction,
  EnforcementActionType,
  PatrolTeamDto,
  RelocationMatchStatus,
  ReportSource,
  ReportStatus,
} from './common';
import type { NearestRelocationSiteDto } from './relocation';

export type AutoDetectOutcome =
  | 'CREATED'
  | 'MERGED_ESCALATED'
  | 'MERGED_NOOP'
  | 'COOLDOWN_SUPPRESSED'
  | 'FALSE_POSITIVE_REJECTED';

export type AiVerificationStatus =
  | 'VERIFIED_VALID'
  | 'REJECTED_FALSE_POSITIVE'
  | 'FALLBACK_UNVERIFIED'
  | 'SKIPPED';

export type AiObservedObjectType =
  | 'PKL_GEROBAK'
  | 'PKL_TENDA_LAPAK'
  | 'MOTOR_PARKIR'
  | 'GEROBAK_SAMPAH'
  | 'KENDARAAN_MELINTAS'
  | 'PEJALAN_KAKI'
  | 'BANGUNAN_TOKO'
  | 'TIDAK_JELAS'
  | 'LAINNYA';

export interface AiDetectedBoxDto {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  missedByYolo: boolean;
}

export interface AiVerificationSummaryDto {
  status: AiVerificationStatus;
  model: string | null;
  isValidPklViolation: boolean | null;
  confidence: number | null;
  observedObjectType: AiObservedObjectType | null;
  estimatedPklCount: number | null;
  isOnRestrictedArea: boolean | null;
  reason: string;
  latencyMs: number;
  fallbackReason?: string;
  detectedBoxes?: AiDetectedBoxDto[];
  missedByYoloCount?: number;
}

export interface AutoDetectPayload {
  cameraId: string;
  source: ReportSource;
  currentActiveViolators: number;
  maxConfidence: number;
  isSimulationMode: boolean;
}

export interface RelocationAllocationInput {
  relocationSiteId: string;
  allocatedCount: number;
}

export interface RelocationAllocationDto {
  id: string;
  relocationSiteId: string;
  relocationSiteName: string;
  allocatedCount: number;
  rankOrder: number;
  isRecommended: boolean;
}

export interface RelocationReplanSuggestion {
  recommendedRelocationSiteId: string | null;
  relocationMatchStatus: RelocationMatchStatus;
  unaccommodatedPklCount: number;
  allocations: Array<{
    relocationSiteId: string;
    relocationSiteName: string;
    allocatedCount: number;
    rankOrder: number;
    distanceMeters: number;
    distanceLabel: string;
  }>;
  skippedFullSites: Array<{
    id: string;
    name: string;
    distanceMeters: number;
    effectiveAvailableCapacity: number;
  }>;
}

export interface AutoDetectResponseData {
  outcome: AutoDetectOutcome;
  merged: boolean;
  escalated: boolean;
  suppressedByCooldown: boolean;
  rejectedAsFalsePositive?: boolean;
  cooldownRemainingSec?: number;
  aiVerification?: AiVerificationSummaryDto;
  report?: {
    id: string;
    reportCode: string;
    cameraId: string;
    assignedTeamId: string | null;
    status: ReportStatus;
    detectedCount: number;
    beforeImageUrl: string;
    recommendedRelocationSiteId: string | null;
    relocationMatchStatus: RelocationMatchStatus | null;
    unaccommodatedPklCount: number;
    createdAt: string;
  };
}

export interface SubmitReportActionPayload {
  actionType?: EnforcementActionType;
  actualPklCount?: number;
  educatedPklCount?: number;
  relocatedPklCount?: number;
  enforcedPklCount?: number;
  educationNotes: string;
  relocationRequested?: boolean;
  allocations?: RelocationAllocationInput[];
}

export type ValidateReportPayload =
  | { decision: 'APPROVE'; overrideAllocations?: RelocationAllocationInput[] }
  | { decision: 'REQUEST_REVISION'; revisionReason: string };

export interface AssignRelocationPayload {
  relocationSiteId?: string;
  allocations?: RelocationAllocationInput[];
}

export interface AuditLogDto {
  id: string;
  reportId: string;
  actorId: string | null;
  actorRole: string;
  actorName: string;
  action: AuditAction;
  fromStatus: ReportStatus | null;
  toStatus: ReportStatus;
  note: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface ViolationReportDto {
  id: string;
  reportCode: string;
  regionId: string;
  cameraId: string;
  zoneId: string | null;
  assignedTeamId: string | null;
  source: ReportSource;
  status: ReportStatus;
  address: string;
  lat: number;
  lng: number;
  detectedCount: number;
  maxConfidence: number;
  beforeImageUrl: string;
  isSimulationMode: boolean;
  afterImageUrl: string | null;
  actionType: EnforcementActionType | null;
  actualPklCount: number | null;
  educatedPklCount: number;
  relocatedPklCount: number;
  enforcedPklCount: number;
  educationNotes: string | null;
  relocationRequested: boolean;
  actionByUserId: string | null;
  actionSubmittedAt: string | null;
  validatedByUserId: string | null;
  validatedAt: string | null;
  revisionReason: string | null;
  recommendedRelocationSiteId: string | null;
  relocationSiteId: string | null;
  relocationMatchStatus: RelocationMatchStatus | null;
  unaccommodatedPklCount: number;
  relocationCapacityCommitted: boolean;
  relocationAssignedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ViolationReportDetailDto extends ViolationReportDto {
  cameraName?: string;
  zoneName?: string | null;
  assignedTeam?: PatrolTeamDto | null;
  recommendedRelocationSiteName?: string | null;
  relocationSiteName?: string | null;
  relocationAllocations: RelocationAllocationDto[];
  auditLogs: AuditLogDto[];
  nearestRelocationSites: NearestRelocationSiteDto[];
  availableRelocationSites?: NearestRelocationSiteDto[];
}
