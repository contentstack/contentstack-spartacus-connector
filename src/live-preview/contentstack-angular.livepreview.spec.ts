import { ContentstackAngularService, type LivePreviewSdk } from './contentstack-angular.service';
import { visualBuilderHost } from './live-preview-gate';
import { CONTENTSTACK_MESSAGE_ENVELOPE } from './message-origin-filter';

const CONFIG = {
  apiKey: 'key',
  environment: 'preview',
  branch: 'main',
  locale: 'en-us',
};

/** Every Contentstack region and the host of the app that runs Visual Builder there. */
const REGIONS: [region: string, appHost: string][] = [
  ['us', 'app.contentstack.com'],
  ['eu', 'eu-app.contentstack.com'],
  ['au', 'au-app.contentstack.com'],
  ['azure-na', 'azure-na-app.contentstack.com'],
  ['azure-eu', 'azure-eu-app.contentstack.com'],
  ['gcp-na', 'gcp-na-app.contentstack.com'],
  ['gcp-eu', 'gcp-eu-app.contentstack.com'],
];

const editorMessage = {
  eventManager: CONTENTSTACK_MESSAGE_ENVELOPE,
  channel: 'visual-builder',
  type: 'anything',
  metadata: { nature: 'REQUEST', hash: 'h' },
};

/** The service with a stand-in SDK that, like the real one, listens as soon as it loads. */
class TestService extends ContentstackAngularService {
  readonly received: MessageEvent[] = [];
  readonly calls: string[] = [];
  loads = 0;
  failWith: Error | undefined;

  protected override loadSdk(): Promise<LivePreviewSdk> {
    this.loads++;
    if (this.failWith) {
      return Promise.reject(this.failWith);
    }
    window.addEventListener('message', (event) => this.received.push(event));
    return Promise.resolve({
      hash: 'live-hash',
      init: () => {
        this.calls.push('init');
        return Promise.resolve(undefined);
      },
      onEntryChange: () => {
        this.calls.push('onEntryChange');
        return 'callback-1';
      },
    } as unknown as LivePreviewSdk);
  }
}

function post(origin: string, data: unknown = editorMessage): void {
  window.dispatchEvent(new MessageEvent('message', { origin, data }));
}

describe('ContentstackAngularService', () => {
  let service: TestService;

  beforeEach(() => {
    const win = new EventTarget() as unknown as Window & typeof globalThis;
    Object.defineProperty(win, 'location', { value: { origin: 'https://shop.example.com' } });
    (globalThis as { window?: unknown }).window = win;
    service = new TestService();
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    jest.restoreAllMocks();
  });

  it('does not load the SDK until Live Preview starts', () => {
    expect(service.loads).toBe(0);
    expect(service.hash).toBe('');
  });

  it.each(REGIONS)(
    'in region %s, lets only %s reach the SDK, with the filter in place first',
    async (region, appHost) => {
      service.init({ ...CONFIG, clientUrlHost: visualBuilderHost({ region } as never) });
      await service.onEntryChange(() => undefined);

      post('https://other-site.example');
      REGIONS.filter(([, other]) => other !== appHost).forEach(([, other]) =>
        post(`https://${other}`),
      );
      expect(service.received).toHaveLength(0);

      post(`https://${appHost}`);
      expect(service.received).toHaveLength(1);
    },
  );

  it('without an app host, uses the North America app', async () => {
    service.init(CONFIG);
    await service.onEntryChange(() => undefined);

    post('https://eu-app.contentstack.com');
    expect(service.received).toHaveLength(0);

    post('https://app.contentstack.com');
    expect(service.received).toHaveLength(1);
  });

  it('starts the SDK once and registers callbacks after it', async () => {
    service.init(CONFIG);
    service.init(CONFIG);
    await expect(service.onEntryChange(() => undefined)).resolves.toBe('callback-1');

    expect(service.loads).toBe(1);
    expect(service.calls).toEqual(['init', 'onEntryChange']);
    expect(service.hash).toBe('live-hash');
  });

  it('reports a failed SDK download without breaking the page', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    service.failWith = new Error('offline');
    service.init(CONFIG);

    await expect(service.onEntryChange(() => undefined)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(service.hash).toBe('');
  });

  it('resolves to undefined when the SDK was never started', async () => {
    await expect(service.onEntryChange(() => undefined)).resolves.toBeUndefined();
    expect(service.loads).toBe(0);
  });
});
