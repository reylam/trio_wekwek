import type { PatrolTeamDto, RegionDto, UserRole } from './common';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface DemoLoginRequest {
  demoKey: string;
}

export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  noTelp?: string | null;
  role: UserRole;
  isDemo: boolean;
  team: PatrolTeamDto | null;
  region: RegionDto;
}

export interface AuthLoginResponseData {
  token: string;
  user: AuthUserDto;
}
