// Sign-in screen state (ADR-080), kept free of React so it can be tested: two steps (where to
// send the code, then the code), and plain-word messages for every server answer.
import { ApiError, InsecureApiUrlError, isNetworkFailure, type Destination } from './api';

export type Channel = Destination['channel'];

export type SignInState = {
  step: 'destination' | 'code';
  channel: Channel;
  destination: string;
  code: string;
  busy: boolean;
  /** English message key (translated when shown), or null. */
  error: string | null;
  /** Code returned by a non-production API's development sender; never sent anywhere. */
  developmentCode: string | null;
};

export type SignInAction =
  | { type: 'channel'; channel: Channel }
  | { type: 'destination'; value: string }
  | { type: 'code'; value: string }
  | { type: 'busy' }
  | { type: 'sent'; developmentCode: string | null }
  | { type: 'failed'; error: string }
  | { type: 'signedIn' }
  | { type: 'back' };

export const initialSignIn: SignInState = {
  step: 'destination',
  channel: 'email',
  destination: '',
  code: '',
  busy: false,
  error: null,
  developmentCode: null,
};

export function signInReducer(state: SignInState, action: SignInAction): SignInState {
  switch (action.type) {
    case 'channel':
      return { ...state, channel: action.channel, destination: '', error: null };
    case 'destination':
      return { ...state, destination: action.value };
    case 'code':
      return { ...state, code: action.value.replace(/\D/g, '').slice(0, 6) };
    case 'busy':
      return { ...state, busy: true, error: null };
    case 'sent':
      return {
        ...state,
        step: 'code',
        busy: false,
        code: '',
        developmentCode: action.developmentCode,
      };
    case 'failed':
      return { ...state, busy: false, error: action.error };
    case 'signedIn':
      return { ...initialSignIn, channel: state.channel };
    case 'back':
      return { ...state, step: 'destination', code: '', error: null, developmentCode: null };
  }
}

/** The request body for the current step. */
export const destinationOf = (state: SignInState): Destination =>
  state.channel === 'email'
    ? { channel: 'email', destination: state.destination.trim() }
    : { channel: 'sms', destination: state.destination.trim() };

export const canSend = (state: SignInState) => !state.busy && state.destination.trim().length > 0;
export const canVerify = (state: SignInState) => !state.busy && /^\d{6}$/.test(state.code);

/** A plain-word message (English key, translated on screen) for a failed start or verify. */
export function signInError(error: unknown, channel: Channel): string {
  if (isNetworkFailure(error))
    return 'Cannot reach the eTravel server. Check your connection and try again.';
  if (error instanceof InsecureApiUrlError)
    return 'This build is set up without a secure (https) server address, so it cannot connect.';
  if (!(error instanceof ApiError)) return 'That did not work. Try again.';
  if (error.code === 'VALIDATION_ERROR') {
    if (error.fields.some((field) => field.path === 'code')) return 'Enter the 6-digit code.';
    return channel === 'email'
      ? 'Enter a valid email address.'
      : 'Enter the phone number with + and the country code.';
  }
  switch (error.code) {
    case 'OTP_RATE_LIMIT':
      return 'Too many codes were requested. Wait 15 minutes and try again.';
    case 'OTP_INVALID':
      return 'The code is wrong or has expired. Request a new code.';
    case 'OTP_UNAVAILABLE':
      return 'One-time-code sign-in is not available in this environment yet.';
    case 'NOT_FOUND':
      // The rollout flag is off: the server answers 404 for both native routes.
      return 'One-time-code sign-in is switched off on this server.';
  }
  if (error.status === 429) return 'Too many codes were requested. Wait 15 minutes and try again.';
  return 'That did not work. Try again.';
}
