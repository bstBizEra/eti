import { ApiError } from '../api';
import {
  canSend,
  canVerify,
  destinationOf,
  initialSignIn,
  signInError,
  signInReducer,
  type SignInAction,
} from '../signIn';

const run = (...actions: SignInAction[]) => actions.reduce(signInReducer, initialSignIn);

describe('sign-in flow state', () => {
  it('moves from destination to code and back, keeping only digits in the code', () => {
    let state = run(
      { type: 'channel', channel: 'sms' },
      { type: 'destination', value: ' +856 20 5555 0000 ' },
    );
    expect(canSend(state)).toBe(true);
    expect(destinationOf(state)).toEqual({ channel: 'sms', destination: '+8562055550000' });
    state = signInReducer(state, { type: 'busy' });
    expect(canSend(state)).toBe(false);
    state = signInReducer(state, { type: 'sent', developmentCode: '123456' });
    expect(state.step).toBe('code');
    expect(state.busy).toBe(false);
    expect(state.developmentCode).toBe('123456');
    state = signInReducer(state, { type: 'code', value: '12a34-5678' });
    expect(state.code).toBe('123456');
    expect(canVerify(state)).toBe(true);
    state = signInReducer(state, { type: 'back' });
    expect(state.step).toBe('destination');
    expect(state.developmentCode).toBeNull();
    expect(state.destination).toBe(' +856 20 5555 0000 ');
  });

  it('clears the destination when the channel changes and resets after sign-in', () => {
    let state = run(
      { type: 'destination', value: 'a@example.test' },
      { type: 'channel', channel: 'sms' },
    );
    expect(state.destination).toBe('');
    expect(canSend(state)).toBe(false);
    state = run(
      { type: 'destination', value: 'a@example.test' },
      { type: 'sent', developmentCode: null },
      { type: 'code', value: '000000' },
      { type: 'signedIn' },
    );
    expect(state).toEqual(initialSignIn);
  });

  it('M5: a local Lao number becomes +856, and Settings defaults apply until the person chooses', () => {
    let state = run(
      { type: 'defaults', channel: 'sms', dialCode: '+856' },
      { type: 'destination', value: '020 5555 0000' },
    );
    expect(state.channel).toBe('sms');
    expect(destinationOf(state)).toEqual({ channel: 'sms', destination: '+8562055550000' });
    state = run({ type: 'dialCode', value: '+66' }, { type: 'channel', channel: 'sms' });
    state = signInReducer(state, { type: 'destination', value: '081 234 5678' });
    expect(destinationOf(state).destination).toBe('+66812345678');
    state = signInReducer(state, { type: 'defaults', channel: 'email', dialCode: '+856' });
    expect(state.channel).toBe('sms');
    expect(state.dialCode).toBe('+66');
  });

  it('records a failure and stops being busy', () => {
    const state = run({ type: 'busy' }, { type: 'failed', error: 'x' });
    expect(state).toMatchObject({ busy: false, error: 'x' });
  });
});

describe('sign-in errors in plain words', () => {
  it.each([
    [
      new ApiError(429, 'OTP_RATE_LIMIT'),
      'Too many codes were requested. Wait 15 minutes and try again.',
    ],
    [new ApiError(400, 'OTP_INVALID'), 'The code is wrong or has expired. Request a new code.'],
    [new ApiError(404, 'NOT_FOUND'), 'One-time-code sign-in is switched off on this server.'],
    [
      new ApiError(503, 'OTP_UNAVAILABLE'),
      'One-time-code sign-in is not available in this environment yet.',
    ],
    [
      new ApiError(400, 'VALIDATION_ERROR', [{ path: 'code', message: 'x' }]),
      'Enter the 6-digit code.',
    ],
    [new ApiError(500, 'INTERNAL_ERROR'), 'That did not work. Try again.'],
    [
      new TypeError('Network request failed'),
      'Cannot reach the eTravel server. Check your connection and try again.',
    ],
  ])('%s', (error, message) => {
    expect(signInError(error, 'email')).toBe(message);
  });

  it('names the destination field by channel', () => {
    const invalid = new ApiError(400, 'VALIDATION_ERROR', [{ path: 'destination', message: 'x' }]);
    expect(signInError(invalid, 'email')).toBe('Enter a valid email address.');
    expect(signInError(invalid, 'sms')).toBe('Check the phone number and the country code.');
  });
});
