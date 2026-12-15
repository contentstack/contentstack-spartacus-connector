import { Subject, of, throwError } from 'rxjs';
import {
  DEFAULT_VARIANT_RESOLVER_TIMEOUT_MS,
  resolveVariantAliases,
  sanitizeVariantAliases,
} from './variant-alias-resolver';

/**
 * Pure-logic spec (no TestBed) for the variant-alias seam: sanitizing the app's
 * alias list and the fail-open resolver around the injected observable.
 */
describe('sanitizeVariantAliases', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes valid aliases through in app order', () => {
    expect(sanitizeVariantAliases(['beta', 'alpha_1', 'Gamma-2'])).toEqual([
      'beta',
      'alpha_1',
      'Gamma-2',
    ]);
  });

  it('drops invalid characters, empty strings and aliases over 100 characters', () => {
    const tooLong = 'a'.repeat(101);
    const exactly100 = 'b'.repeat(100);
    expect(
      sanitizeVariantAliases(['ok', 'bad space', 'dot.ed', '', tooLong, exactly100, 'sl/ash']),
    ).toEqual(['ok', exactly100]);
  });

  it('keeps at most 20 aliases and drops the extras', () => {
    const input = Array.from({ length: 25 }, (_, i) => `v${i}`);
    const out = sanitizeVariantAliases(input);
    expect(out).toHaveLength(20);
    expect(out).toEqual(input.slice(0, 20));
  });

  it('removes duplicates, keeping the first occurrence', () => {
    expect(sanitizeVariantAliases(['b', 'a', 'b', 'c', 'a'])).toEqual(['b', 'a', 'c']);
  });

  it('emits exactly one warning when anything is dropped, and never includes an alias value', () => {
    const warn = jest.fn();
    const secretish = ['Zq9#leak', 'Yx8!leak', 'Wv7 leak'];
    const out = sanitizeVariantAliases(['good', ...secretish, 'good'], warn);

    expect(out).toEqual(['good']);
    expect(warn).toHaveBeenCalledTimes(1);
    const message: string = warn.mock.calls[0][0];
    for (const value of secretish) {
      expect(message).not.toContain(value);
    }
    expect(message).not.toContain('good');
  });

  it('does not warn when nothing is dropped', () => {
    const warn = jest.fn();
    sanitizeVariantAliases(['alpha', 'beta'], warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns [] for null, undefined and empty input', () => {
    expect(sanitizeVariantAliases(null)).toEqual([]);
    expect(sanitizeVariantAliases(undefined)).toEqual([]);
    expect(sanitizeVariantAliases([])).toEqual([]);
  });
});

describe('resolveVariantAliases', () => {
  const TIMEOUT = 1500;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('exposes a 1500 ms default timeout', () => {
    expect(DEFAULT_VARIANT_RESOLVER_TIMEOUT_MS).toBe(1500);
  });

  it('emits [] when no aliases observable is provided', () => {
    const emitted: string[][] = [];
    resolveVariantAliases(undefined, TIMEOUT).subscribe((v) => emitted.push(v));
    expect(emitted).toEqual([[]]);
  });

  it('emits the sanitized value when the source answers in time', () => {
    const emitted: string[][] = [];
    resolveVariantAliases(of(['a', 'a', 'bad value']), TIMEOUT).subscribe((v) => emitted.push(v));
    expect(emitted).toEqual([['a']]);
  });

  it('emits [] after timeoutMs when the source stays silent', () => {
    const source = new Subject<string[]>();
    const emitted: string[][] = [];
    resolveVariantAliases(source, TIMEOUT).subscribe((v) => emitted.push(v));

    jest.advanceTimersByTime(TIMEOUT - 1);
    expect(emitted).toEqual([]);

    jest.advanceTimersByTime(1);
    expect(emitted).toEqual([[]]);
  });

  it('emits [] when the source errors', () => {
    const emitted: string[][] = [];
    resolveVariantAliases(
      throwError(() => new Error('boom')),
      TIMEOUT,
    ).subscribe((v) => emitted.push(v));
    expect(emitted).toEqual([[]]);
  });

  it('uses only the first value and completes after it', () => {
    const source = new Subject<string[]>();
    const emitted: string[][] = [];
    let completed = false;
    resolveVariantAliases(source, TIMEOUT).subscribe({
      next: (v) => emitted.push(v),
      complete: () => (completed = true),
    });

    source.next(['first']);
    source.next(['second']);

    expect(emitted).toEqual([['first']]);
    expect(completed).toBe(true);
  });
});
