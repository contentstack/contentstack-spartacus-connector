import {
  CONTENTSTACK_MESSAGE_ENVELOPE,
  allowedMessageOrigins,
  installContentstackMessageFilter,
  isContentstackMessage,
  shouldBlockMessage,
  type MessageEventTarget,
} from './message-origin-filter';

const APP = 'https://app.contentstack.com';
const STOREFRONT = 'https://shop.example.com';
const OTHER_SITE = 'https://other-site.example';

const csMessage = (type = 'init') => ({
  eventManager: CONTENTSTACK_MESSAGE_ENVELOPE,
  channel: 'visual-builder',
  type,
  metadata: { nature: 'REQUEST', hash: 'h1' },
});

/** Dispatch a `message` event the way the browser does for `postMessage`. */
function post(target: EventTarget, data: unknown, origin: string): void {
  target.dispatchEvent(new MessageEvent('message', { data, origin }));
}

describe('isContentstackMessage', () => {
  it('recognises the Contentstack post-message envelope', () => {
    expect(isContentstackMessage(csMessage())).toBe(true);
  });

  it.each([
    ['another envelope', { eventManager: 'other' }],
    ['a plain object', { type: 'init' }],
    ['a string', CONTENTSTACK_MESSAGE_ENVELOPE],
    ['null', null],
    ['undefined', undefined],
  ])('ignores %s', (_label, data) => {
    expect(isContentstackMessage(data)).toBe(false);
  });
});

describe('allowedMessageOrigins', () => {
  it('allows the Contentstack app host and the storefront origin', () => {
    expect(allowedMessageOrigins('app.contentstack.com', STOREFRONT)).toEqual([APP, STOREFRONT]);
  });

  it('follows the region app host', () => {
    expect(allowedMessageOrigins('eu-app.contentstack.com')).toEqual([
      'https://eu-app.contentstack.com',
    ]);
  });

  it('never allows the opaque "null" origin', () => {
    expect(allowedMessageOrigins('app.contentstack.com', 'null')).toEqual([APP]);
  });
});

describe('shouldBlockMessage', () => {
  const allowed = allowedMessageOrigins('app.contentstack.com', STOREFRONT);

  it('blocks a Contentstack message from another origin', () => {
    expect(shouldBlockMessage({ origin: OTHER_SITE, data: csMessage() }, allowed)).toBe(true);
  });

  it('blocks a Contentstack message from a look-alike host', () => {
    expect(
      shouldBlockMessage(
        { origin: 'https://app.contentstack.com.other-site.example', data: csMessage() },
        allowed,
      ),
    ).toBe(true);
    expect(
      shouldBlockMessage({ origin: 'http://app.contentstack.com', data: csMessage() }, allowed),
    ).toBe(true);
  });

  it('blocks a Contentstack message from a sandboxed frame', () => {
    expect(shouldBlockMessage({ origin: 'null', data: csMessage() }, allowed)).toBe(true);
  });

  it('lets Contentstack messages from the app and the storefront through', () => {
    expect(shouldBlockMessage({ origin: APP, data: csMessage() }, allowed)).toBe(false);
    expect(shouldBlockMessage({ origin: STOREFRONT, data: csMessage() }, allowed)).toBe(false);
  });

  it('never touches messages that are not Contentstack messages', () => {
    expect(shouldBlockMessage({ origin: OTHER_SITE, data: { type: '3ds-result' } }, allowed)).toBe(
      false,
    );
  });
});

describe('installContentstackMessageFilter', () => {
  let target: EventTarget;
  let sdk: jest.Mock;
  let remove: () => void;

  beforeEach(() => {
    target = new EventTarget();
    sdk = jest.fn();
    // Listeners on the target run in the order they were added, in browsers and
    // in Node, so the filter goes first (as `ContentstackAngularService` does).
    remove = installContentstackMessageFilter(
      allowedMessageOrigins('app.contentstack.com', STOREFRONT),
      target as unknown as MessageEventTarget,
    );
    target.addEventListener('message', sdk);
  });

  afterEach(() => remove());

  it('keeps a Contentstack message from another origin away from the SDK', () => {
    post(target, csMessage(), OTHER_SITE);
    expect(sdk).not.toHaveBeenCalled();
  });

  it('delivers a Contentstack message from the Contentstack app', () => {
    post(target, csMessage(), APP);
    expect(sdk).toHaveBeenCalledTimes(1);
  });

  it('delivers every other message, whatever its origin', () => {
    post(target, { type: 'payment-complete' }, 'https://pay.example');
    expect(sdk).toHaveBeenCalledTimes(1);
  });

  it('installs once per target', () => {
    const again = installContentstackMessageFilter(
      [OTHER_SITE],
      target as unknown as MessageEventTarget,
    );
    expect(again).toBe(remove);
    post(target, csMessage(), OTHER_SITE);
    expect(sdk).not.toHaveBeenCalled();
  });

  it('stops filtering once removed', () => {
    remove();
    post(target, csMessage(), OTHER_SITE);
    expect(sdk).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a window (server-side rendering)', () => {
    expect(() => installContentstackMessageFilter([APP], undefined)()).not.toThrow();
  });
});
