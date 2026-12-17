import { Route, expect, test as base } from '@playwright/test';

export const APPLE = 1;
export const ZEBRA = 2;
/** Nothing links to this page, but it links to others */
export const ORPHAN = 3;
/** There are more of these between Apple and Zebra than fit in a column */
export const MIDDLE_IDS = Array.from({ length: 60 }, (_, i) => 100 + i);

const titles = new Map([
  [APPLE, 'Apple'],
  [ZEBRA, 'Zebra'],
  [ORPHAN, 'Orphan'],
  ...MIDDLE_IDS.map((id): [number, string] => [id, `Middle ${id}`]),
]);

const paths: Record<string, number[][]> = {
  [`/paths/${APPLE}/${ZEBRA}`]: MIDDLE_IDS.map((id) => [APPLE, id, ZEBRA]),
  [`/paths/${APPLE}/${ORPHAN}`]: [],
  [`/paths/${ORPHAN}/${APPLE}`]: [[ORPHAN, MIDDLE_IDS[0], APPLE]],
};

function wikiwalk({ pathname }: URL) {
  if (pathname === '/status') {
    return { date: '2026-01-01', vertexCount: 1234, edgeCount: 5678 };
  }
  if (pathname === '/top-graph') {
    return {
      vertexes: [
        { id: '1', title: 'Apple', top: true, rank: 1 },
        { id: '2', title: 'Zebra', top: true, rank: 2 },
        { id: '100', title: 'Middle 100', top: false, rank: null },
      ],
      edges: [
        { source: '1', target: '100' },
        { source: '100', target: '2' },
      ],
    };
  }
  const found = paths[pathname];
  return found && {
    paths: found,
    count: found.length,
    degrees: found.length > 0 ? found[0].length - 1 : null,
    duration: 1,
  };
}

function wikipedia({ searchParams }: URL) {
  const term = searchParams.get('gpssearch')?.toLowerCase();
  const ids = searchParams.get('pageids')?.split('|').map(Number);
  const pages = [...titles]
    .filter(([id, title]) => term !== undefined
      ? title.toLowerCase().startsWith(term)
      : ids?.includes(id))
    .map(([pageid, title], index) => [pageid, {
      pageid,
      title,
      index,
      ns: 0,
      fullurl: `https://en.wikipedia.org/wiki/${title.replace(' ', '_')}`,
      terms: { description: [`About ${title}`] },
    }]);
  return { query: { pages: Object.fromEntries(pages) } };
}

/**
 * Replaces everything outside the app with fake data, and fails the test if the
 * page logs an error, throws, or makes a request that is not faked.
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [async ({ context, page, baseURL }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`Uncaught: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`Logged: ${message.text()}`);
    });

    const respond = (route: Route, url: URL, json: unknown) => {
      if (json) return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
      problems.push(`Unexpected request: ${url}`);
      return route.abort();
    };
    await context.route((url) => url.origin !== baseURL, (route) => {
      const url = new URL(route.request().url());
      switch (url.hostname) {
        case 'wikiwalk.app':
          return respond(route, url, wikiwalk(url));
        case 'en.wikipedia.org':
          return respond(route, url, url.pathname === '/w/api.php' && wikipedia(url));
        case 'www.googletagmanager.com':
          return route.fulfill({ contentType: 'text/javascript', body: '' });
        case 'fonts.googleapis.com':
          return route.fulfill({ contentType: 'text/css', body: '' });
        default:
          return respond(route, url, undefined);
      }
    });

    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});

export { expect };
