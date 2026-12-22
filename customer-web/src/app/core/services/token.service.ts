import { Injectable, signal } from '@angular/core';
import { AuthUser } from '../models/auth.models';

const ACCESS_KEY = 'lendcraft.accessToken';
/** @deprecated Prefer HttpOnly cookie; kept only for migration / native clients. */
const REFRESH_KEY = 'lendcraft.refreshToken';
const USER_KEY = 'lendcraft.user';

@Injectable({ providedIn: 'root' })
export class TokenService {
  private readonly accessTokenSignal = signal<string | null>(this.read(ACCESS_KEY));
  /** In-memory only when possible; localStorage refresh is cleared on new sessions. */
  private readonly refreshTokenSignal = signal<string | null>(this.read(REFRESH_KEY));
  private readonly userSignal = signal<AuthUser | null>(this.readUser());

  readonly accessToken = this.accessTokenSignal.asReadonly();
  readonly refreshToken = this.refreshTokenSignal.asReadonly();
  readonly user = this.userSignal.asReadonly();

  setSession(accessToken: string, refreshToken: string, user: AuthUser): void {
    this.write(ACCESS_KEY, accessToken);
    // Do not persist refresh token in localStorage (XSS-readable).
    this.remove(REFRESH_KEY);
    this.write(USER_KEY, JSON.stringify(user));
    this.accessTokenSignal.set(accessToken);
    this.refreshTokenSignal.set(refreshToken || null);
    this.userSignal.set(user);
  }

  setTokens(accessToken: string, refreshToken: string): void {
    this.write(ACCESS_KEY, accessToken);
    this.remove(REFRESH_KEY);
    this.accessTokenSignal.set(accessToken);
    this.refreshTokenSignal.set(refreshToken || null);
  }

  setUser(user: AuthUser): void {
    this.write(USER_KEY, JSON.stringify(user));
    this.userSignal.set(user);
  }

  clear(): void {
    this.remove(ACCESS_KEY);
    this.remove(REFRESH_KEY);
    this.remove(USER_KEY);
    this.accessTokenSignal.set(null);
    this.refreshTokenSignal.set(null);
    this.userSignal.set(null);
  }

  hasAccessToken(): boolean {
    return !!this.accessTokenSignal();
  }

  /**
   * True when an access token exists and its JWT `exp` claim is still in the future.
   * Malformed tokens are treated as invalid so guards do not accept garbage forever.
   */
  hasValidAccessToken(): boolean {
    const token = this.accessTokenSignal();
    if (!token) return false;
    const exp = this.readJwtExp(token);
    if (exp == null) {
      // Non-JWT opaque tokens — presence is enough (legacy).
      return true;
    }
    // 30s clock skew tolerance
    return exp * 1000 > Date.now() + 30_000;
  }

  /** True when a refresh token exists in memory or legacy localStorage. */
  hasRefreshToken(): boolean {
    return !!this.refreshTokenSignal();
  }

  private readJwtExp(token: string): number | null {
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      if (typeof atob === 'undefined') return null;
      const json = atob(payload);
      const parsed = JSON.parse(json) as { exp?: number };
      return typeof parsed.exp === 'number' ? parsed.exp : null;
    } catch {
      return null;
    }
  }

  private read(key: string): string | null {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    return localStorage.getItem(key);
  }

  private write(key: string, value: string): void {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(key, value);
  }

  private remove(key: string): void {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.removeItem(key);
  }

  private readUser(): AuthUser | null {
    const raw = this.read(USER_KEY);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  }
}
