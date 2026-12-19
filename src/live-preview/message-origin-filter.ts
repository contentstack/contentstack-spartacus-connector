/**
 * Origin filter for Contentstack Live Preview / Visual Builder messages (DX-36099).
 *
 * Only the Contentstack app may talk to Live Preview on the storefront, so the
 * connector drops Contentstack messages from any other origin.
 *
 * Install it BEFORE `@contentstack/live-preview-utils` is imported. `message`
 * events are dispatched on `window` itself, and browsers call listeners on the
 * target in the order they were added, capture or not.
 * `ContentstackAngularService.init` installs the filter, then imports the SDK;
 * apps should leave loading the SDK to the connector.
 *
 * It stops a message only when BOTH hold:
 *  - it is in the Contentstack envelope, and
 *  - its origin is not the Contentstack app that runs Visual Builder for this
 *    stack's region (or the storefront's own origin).
 * Every other message (payment and 3-D Secure frames, analytics, the app's own
 * `postMessage` traffic) passes through untouched.
 */

/** `eventManager` value of every message `@contentstack/advanced-post-message` sends. */
export const CONTENTSTACK_MESSAGE_ENVELOPE = 'contentstack-adv-post-message';

/** The parts of a `message` event the filter reads. */
export interface FilterableMessage {
  origin: string;
  data: unknown;
}

/** Whether a message is in the envelope the Contentstack Live Preview SDK acts on. */
export function isContentstackMessage(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { eventManager?: unknown }).eventManager === CONTENTSTACK_MESSAGE_ENVELOPE
  );
}

/**
 * Origins allowed to send Contentstack messages: the Contentstack app on
 * `appHost` (e.g. `app.contentstack.com`) and the storefront's own origin.
 */
export function allowedMessageOrigins(appHost: string, ownOrigin?: string): string[] {
  const origins: string[] = [];
  if (appHost) {
    origins.push(`https://${appHost}`);
  }
  if (ownOrigin && ownOrigin !== 'null') {
    origins.push(ownOrigin);
  }
  return origins;
}

/** True when the message must not reach the Live Preview SDK. */
export function shouldBlockMessage(
  message: FilterableMessage,
  allowedOrigins: readonly string[],
): boolean {
  return isContentstackMessage(message.data) && !allowedOrigins.includes(message.origin);
}

/** Minimal view of `window` the filter needs (injectable for tests). */
export interface MessageEventTarget {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent) => void,
    options: AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: 'message',
    listener: (event: MessageEvent) => void,
    options: EventListenerOptions,
  ): void;
}

const installed = new WeakMap<MessageEventTarget, () => void>();

/**
 * Install the filter on `target` (the browser `window` by default). Installing
 * twice on the same target keeps the first filter. Returns a function that
 * removes it. Does nothing outside a browser (SSR).
 */
export function installContentstackMessageFilter(
  allowedOrigins: readonly string[],
  target: MessageEventTarget | undefined = typeof window !== 'undefined' ? window : undefined,
): () => void {
  if (!target) {
    return () => undefined;
  }
  const existing = installed.get(target);
  if (existing) {
    return existing;
  }
  const allowed = [...allowedOrigins];
  const listener = (event: MessageEvent): void => {
    if (shouldBlockMessage(event, allowed)) {
      event.stopImmediatePropagation();
    }
  };
  target.addEventListener('message', listener, { capture: true });
  const remove = (): void => {
    target.removeEventListener('message', listener, { capture: true });
    installed.delete(target);
  };
  installed.set(target, remove);
  return remove;
}
