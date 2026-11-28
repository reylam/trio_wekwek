import type { SiteCapacityMetrics } from './common';

export interface RelocationSiteDto extends SiteCapacityMetrics {
  id: string;
  regionId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  tradeCategories: string[];
  facilities: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NearestRelocationSiteDto extends SiteCapacityMetrics {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  tradeCategories: string[];
  facilities: string[];
  distanceMeters: number;
  distanceLabel: string;
}

export interface CreateRelocationSiteInput {
  name: string;
  address: string;
  lat: number;
  lng: number;
  tradeCategories: string[];
  facilities: string[];
  maxCapacity?: number;
  occupiedCapacity?: number;
}

export interface UpdateRelocationSiteInput {
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
  tradeCategories?: string[];
  facilities?: string[];
  maxCapacity?: number;
  occupiedCapacity?: number;
}
