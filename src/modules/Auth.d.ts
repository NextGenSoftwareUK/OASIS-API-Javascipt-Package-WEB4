// Hand-written type declaration for src/modules/Auth.js
import type { OASISResponse, OASISSession } from '../core/types';
import type { OASISAvatar } from './Avatar';

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface RegisterData {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword?: string;
  username?: string;
  avatarType?: string;
  title?: string;
  acceptTerms?: boolean;
}

export declare class AuthModule {
  constructor(http: unknown, tokenStore: unknown, avatarModule: unknown);
  getSession(): OASISSession | null;
  isAuthenticated(): boolean;
  login(credentials: LoginCredentials): Promise<OASISResponse & { session?: OASISSession }>;
  register(data: RegisterData): Promise<OASISResponse<OASISAvatar> & { session?: OASISSession }>;
  logout(): Promise<void>;
}
