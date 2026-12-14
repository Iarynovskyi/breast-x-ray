import { SetMetadata } from '@nestjs/common';

export type Role = 'doctor' | 'technician' | 'admin';
export const ROLES: readonly Role[] = ['doctor', 'technician', 'admin'];

export const ROLE_LABEL_UK: Record<Role, string> = {
  doctor: 'лікар',
  technician: 'лаборант',
  admin: 'адміністратор',
};

export const IS_PUBLIC = 'mediscan:public';
export const ROLES_KEY = 'mediscan:roles';
export const ALLOW_PENDING_PASSWORD = 'mediscan:allow-pending-password';
export const SKIP_TOUCH = 'mediscan:skip-touch';

export const Public = () => SetMetadata(IS_PUBLIC, true);

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const AllowPendingPassword = () => SetMetadata(ALLOW_PENDING_PASSWORD, true);

export const SkipTouch = () => SetMetadata(SKIP_TOUCH, true);

export function hasRole(roles: readonly string[] | undefined, ...wanted: Role[]): boolean {
  return Boolean(roles?.some((r) => wanted.includes(r as Role)));
}
