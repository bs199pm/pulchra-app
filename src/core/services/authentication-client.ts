import {jsonByteLength} from '@core/services/sdk-json';
import {reportError} from '@core/services/report-error';
import {Injectable, InjectionToken, Provider, inject} from '@angular/core';
import {ApiError, DisplayCode, ErrorCode} from '@core/interfaces/app-api';
import {isApiError} from '@core/services/app-api-runtime';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {invalidateAccountWork, accountLockPending} from './standard-library-bridge';
import {observeAccountTransition} from '@core/runtime/client.mjs';

export const OBSERVE_ACCOUNT_TRANSITION = new InjectionToken<typeof observeAccountTransition>('OBSERVE_ACCOUNT_TRANSITION', {providedIn: 'root', factory: () => observeAccountTransition});

export const LOCAL_HOST_ACCOUNT = new InjectionToken<() => ReturnType<typeof centralHost>['account']>('LOCAL_HOST_ACCOUNT', {providedIn: 'root', factory: () => () => centralHost().account});


const encoder = new TextEncoder();

export type AuthenticationStatus =
  | {kind: 'enrollment_required'}
  | {kind: 'ready'};

export type AuthenticationEnrollment =
  | {kind: 'configured'}
  | {kind: 'mfa_pending'; secret: string; otpauth_uri: string};

export type AuthenticationAttempt = {kind: 'authenticated'} | {kind: 'mfa_required'};

export type WindowsHelloAvailability =
  | {kind: 'available'}
  | {kind: 'not_configured'}
  | {kind: 'unavailable'};

export interface FocusUnlockPolicy {
  windows_hello: boolean;
  pin: boolean;
}

export type FocusUnlockAttempt =
  | {kind: 'verified'}
  | {kind: 'pin_required'}
  | {kind: 'hello_failed'}
  | {kind: 'rejected'}
  | {kind: 'sign_in_required'};

export type RendererSession =
  | {kind: 'authenticated'; username: string}
  | {kind: 'locked'}
  | {kind: 'focus_required'; username: string; policy: FocusUnlockPolicy};

export interface AuthenticationClient {
  status(): Promise<AuthenticationStatus>;
  prepareRendererSession(): Promise<RendererSession>;
  beginEnrollment(
    username: string,
    passphrase: string,
    enableMfa: boolean,
    enableWindowsHello: boolean,
    focusPin: string | null,
  ): Promise<AuthenticationEnrollment>;
  completeEnrollment(code: string): Promise<AuthenticationStatus>;
  authenticate(
    username: string,
    passphrase: string,
    mfaCode: string | null,
  ): Promise<AuthenticationAttempt>;
  windowsHelloAvailability(): Promise<WindowsHelloAvailability>;
  focusUnlockPolicy(): Promise<FocusUnlockPolicy>;
  verifyFocusUnlock(pin: string | null): Promise<FocusUnlockAttempt>;
  lockAccount(): Promise<void>;
  keepSessionAlive(): Promise<void>;
}

export const PULCHRA_AUTHENTICATION_CLIENT = new InjectionToken<AuthenticationClient>(
  'PULCHRA_AUTHENTICATION_CLIENT',
);

export class AuthenticationBoundaryError extends Error {
  override readonly name = 'AuthenticationBoundaryError';

  constructor(
    readonly code: ErrorCode = 'internal',
    readonly displayCode: DisplayCode = 'unexpected_failure',
    readonly fieldPath: string | null = null,
    readonly registrationReason?: string,
  ) {
    super('Local authentication failed');
  }
}

function normalizeAuthenticationError(error: unknown, enrollment = false): AuthenticationBoundaryError {
  if (error instanceof AuthenticationBoundaryError) return error;
  if (error instanceof CentralHostError && error.status === 409) return new AuthenticationBoundaryError('unauthorized', 'unexpected_failure', 'username');
  if (error instanceof CentralHostError) {
    const reason = 'registrationReason' in error && typeof error.registrationReason === 'string'
      ? error.registrationReason : undefined;
    return new AuthenticationBoundaryError(error.code === 'rejected' ? 'unauthorized' : 'internal',
      error.code === 'unavailable' ? 'resource_unavailable' : 'unexpected_failure', null,
      enrollment ? reason ?? (error.status ? 'local_http_' + error.status : error.code) : undefined);
  }
  if (!isApiError(error)) return new AuthenticationBoundaryError();
  const value: ApiError = error;
  return new AuthenticationBoundaryError(value.code, value.display_code, value.field_path);
}

const MAX_AUTH_REQUEST_BYTES = 2 * 1024;
const MAX_AUTH_RESPONSE_BYTES = 4 * 1024;

function parentWindowHandle(): number | undefined {
  const value = (window as Window & {pulchraDesktop?: {parentWindowHandle?: number}}).pulchraDesktop?.parentWindowHandle;
  return Number.isSafeInteger(value) && value! > 0 ? value : undefined;
}

@Injectable()
export class SdkAuthenticationClient implements AuthenticationClient {
  private readonly account = inject(LOCAL_HOST_ACCOUNT);
  private readonly observeTransition = inject(OBSERVE_ACCOUNT_TRANSITION);

  async keepSessionAlive(): Promise<void> {
    // V2 has no expiring UI session lease. Check actual host authentication;
    // do not fabricate a renewal receipt or add another timer.
    await this.account().info();
  }

  prepareRendererSession(): Promise<RendererSession> {
    return this.call(() => this.observeTransition(async () => {
      const state = await this.account().prepare();
      return state.kind === 'authenticated' ? {kind: state.kind, username: (await this.account().info()).username} : state;
    }), isRendererSession, true);
  }

  status(): Promise<AuthenticationStatus> {
    return this.call(() => this.account().status(), isAuthenticationStatus);
  }

  beginEnrollment(username: string, passphrase: string, enableMfa: boolean,
    enableWindowsHello: boolean, focusPin: string | null): Promise<AuthenticationEnrollment> {
    const input = {username, passphrase, mfa: enableMfa, windows_hello: enableWindowsHello, pin: focusPin,
      ...(enableWindowsHello ? {window_handle: parentWindowHandle()} : {})};
    if (jsonByteLength(input) > MAX_AUTH_REQUEST_BYTES) return Promise.reject(new AuthenticationBoundaryError(
      'internal', 'unexpected_failure', null, 'request_too_large'));
    return this.call(async () => {
      const result = await this.account().create(input);
      if ('status' in result && result.status === 'mfa_pending') {
        return {kind: 'mfa_pending', secret: result.secret, otpauth_uri: result.otpauth_uri};
      }
      if ('username' in result && result.username === username) return {kind: 'configured'};
      throw new AuthenticationBoundaryError('internal', 'unexpected_failure', null, 'invalid_response');
    }, isAuthenticationEnrollment, true, true);
  }

  completeEnrollment(code: string): Promise<AuthenticationStatus> {
    return this.call(() => this.account().confirmMfa({code}), isAuthenticationStatus, true);
  }

  authenticate(username: string, passphrase: string, mfaCode: string | null): Promise<AuthenticationAttempt> {
    const input = {username, passphrase, mfa_code: mfaCode};
    if (jsonByteLength(input) > MAX_AUTH_REQUEST_BYTES) return Promise.reject(new AuthenticationBoundaryError());
    return this.call(() => this.observeTransition(() => this.account().authenticate(input)), isAuthenticationAttempt, true);
  }

  windowsHelloAvailability(): Promise<WindowsHelloAvailability> {
    return this.call(() => this.account().helloAvailability(), isWindowsHelloAvailability);
  }

  focusUnlockPolicy(): Promise<FocusUnlockPolicy> {
    return this.call(async () => {
      const state = await this.prepareRendererSession();
      if (state.kind === 'locked') throw new AuthenticationBoundaryError('unauthorized');
      return state.kind === 'authenticated' ? {windows_hello: false, pin: false} : state.policy;
    }, isFocusUnlockPolicy);
  }

  async verifyFocusUnlock(pin: string | null): Promise<FocusUnlockAttempt> {
    invalidateAccountWork();
    const state = await this.observeTransition(() => this.account().prepare());
    if (state.kind === 'locked') return {kind: 'sign_in_required'};
    if (state.kind === 'authenticated') return {kind: 'verified'};
    if (pin === null && !state.policy.windows_hello && state.policy.pin) return {kind: 'pin_required'};
    if (pin === null && !state.policy.windows_hello) {
      await this.observeTransition(() => this.account().focusResume());
      return {kind: 'verified'};
    }
    try {
      if (pin !== null) await this.observeTransition(() => this.account().focusPin({code: pin}));
      else await this.observeTransition(() => this.account().focusHello({window_handle: parentWindowHandle()}));
      return {kind: 'verified'};
    } catch (error) {
      if (error instanceof CentralHostError && error.code === 'rejected') return {kind: pin === null ? 'hello_failed' : 'rejected'};
      throw normalizeAuthenticationError(error);
    }
  }

  async lockAccount(): Promise<void> {
    accountLockPending.set(true);
    try {await this.call(() => this.observeTransition(() => this.account().lock()), isAccountLocked, true);}
    finally {accountLockPending.set(false); }
  }

  private async call<T>(operation: () => Promise<unknown>, validate: (value: unknown) => value is T, transition = false, enrollment = false): Promise<T> {
    if (transition) invalidateAccountWork();
    let raw: unknown;
    try { raw = await operation(); }
    catch (error) {
      const failure = normalizeAuthenticationError(error, enrollment);
      reportError(error, failure.registrationReason ? 'authentication.sdk.' + failure.registrationReason : 'authentication.sdk');
      throw failure;
    }
    if (jsonByteLength(raw) > MAX_AUTH_RESPONSE_BYTES || !validate(raw)) throw new AuthenticationBoundaryError();
    return raw;
  }

}

@Injectable()
export class FixtureAuthenticationClient implements AuthenticationClient {
  keepSessionAlive(): Promise<void> { return Promise.resolve(); }
  prepareRendererSession(): Promise<RendererSession> {
    return Promise.resolve({kind: 'locked'});
  }

  status(): Promise<AuthenticationStatus> {
    return Promise.resolve({kind: 'ready'});
  }

  beginEnrollment(): Promise<AuthenticationEnrollment> {
    return Promise.resolve({kind: 'configured'});
  }

  completeEnrollment(): Promise<AuthenticationStatus> {
    return this.status();
  }

  authenticate(): Promise<AuthenticationAttempt> {
    return Promise.resolve({kind: 'authenticated'});
  }

  windowsHelloAvailability(): Promise<WindowsHelloAvailability> {
    return Promise.resolve({kind: 'unavailable'});
  }

  focusUnlockPolicy(): Promise<FocusUnlockPolicy> {
    return Promise.resolve({windows_hello: false, pin: false});
  }

  verifyFocusUnlock(): Promise<FocusUnlockAttempt> {
    return Promise.resolve({kind: 'verified'});
  }

  lockAccount(): Promise<void> {
    return Promise.resolve();
  }
}

@Injectable()
export class UnavailableAuthenticationClient implements AuthenticationClient {
  keepSessionAlive(): Promise<void> { return Promise.reject(new AuthenticationBoundaryError()); }
  prepareRendererSession(): Promise<RendererSession> {
    return Promise.reject(new AuthenticationBoundaryError());
  }

  status(): Promise<AuthenticationStatus> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  beginEnrollment(): Promise<AuthenticationEnrollment> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  completeEnrollment(): Promise<AuthenticationStatus> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  authenticate(): Promise<AuthenticationAttempt> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  windowsHelloAvailability(): Promise<WindowsHelloAvailability> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  focusUnlockPolicy(): Promise<FocusUnlockPolicy> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  verifyFocusUnlock(): Promise<FocusUnlockAttempt> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
  lockAccount(): Promise<void> {
    return Promise.reject(new AuthenticationBoundaryError());
  }
}

export function provideSdkAuthenticationClient(): Provider[] {
  return [
    SdkAuthenticationClient,
    {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: SdkAuthenticationClient},
  ];
}

export function provideFixtureAuthenticationClient(): Provider[] {
  return [
    FixtureAuthenticationClient,
    {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: FixtureAuthenticationClient},
  ];
}

export function provideUnavailableAuthenticationClient(): Provider[] {
  return [
    UnavailableAuthenticationClient,
    {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: UnavailableAuthenticationClient},
  ];
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isAuthenticationStatus(value: unknown): value is AuthenticationStatus {
  return (
    exactObject(value, ['kind']) &&
    (value['kind'] === 'enrollment_required' || value['kind'] === 'ready')
  );
}

function isRendererSession(value: unknown): value is RendererSession {
  if (exactObject(value, ['kind'])) return value['kind'] === 'locked';
  return ((exactObject(value, ['kind', 'username']) && value['kind'] === 'authenticated') ||
    (exactObject(value, ['kind', 'username', 'policy']) && value['kind'] === 'focus_required' && isFocusUnlockPolicy(value['policy']))) &&
    typeof value['username'] === 'string' && value['username'].length > 0 &&
    encoder.encode(value['username']).byteLength <= 64 && value['username'].trim() === value['username'] &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value['username']);
}

function isAuthenticationEnrollment(value: unknown): value is AuthenticationEnrollment {
  if (exactObject(value, ['kind'])) return value['kind'] === 'configured';
  return (
    exactObject(value, ['kind', 'secret', 'otpauth_uri']) &&
    value['kind'] === 'mfa_pending' &&
    typeof value['secret'] === 'string' &&
    /^[A-Z2-7]{52}$/u.test(value['secret']) &&
    typeof value['otpauth_uri'] === 'string' &&
    value['otpauth_uri'].startsWith('otpauth://totp/Pulchra:') &&
    encoder.encode(value['otpauth_uri']).byteLength <= 1024
  );
}

function isAuthenticationAttempt(value: unknown): value is AuthenticationAttempt {
  return (
    exactObject(value, ['kind']) &&
    (value['kind'] === 'authenticated' || value['kind'] === 'mfa_required')
  );
}

function isWindowsHelloAvailability(value: unknown): value is WindowsHelloAvailability {
  return (
    exactObject(value, ['kind']) &&
    (value['kind'] === 'available' ||
      value['kind'] === 'not_configured' ||
      value['kind'] === 'unavailable')
  );
}

function isFocusUnlockPolicy(value: unknown): value is FocusUnlockPolicy {
  return (
    exactObject(value, ['pin', 'windows_hello']) &&
    typeof value['windows_hello'] === 'boolean' &&
    typeof value['pin'] === 'boolean'
  );
}

function isFocusUnlockAttempt(value: unknown): value is FocusUnlockAttempt {
  return (
    exactObject(value, ['kind']) &&
    (value['kind'] === 'verified' ||
      value['kind'] === 'pin_required' ||
      value['kind'] === 'hello_failed' ||
      value['kind'] === 'rejected' ||
      value['kind'] === 'sign_in_required')
  );
}

function isAccountLocked(value: unknown): value is {kind: 'locked'} {
  return exactObject(value, ['kind']) && value['kind'] === 'locked';
}
