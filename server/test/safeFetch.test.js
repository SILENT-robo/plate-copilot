import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import test from 'node:test';
import {
  SAFE_FETCH_MAX_BINARY_BYTES,
  SAFE_FETCH_MAX_PAGE_BYTES,
  SAFE_FETCH_MAX_URL_LENGTH,
  SAFE_FETCH_USER_AGENT,
  SafeFetchError,
  isBlockedIp,
  isBlockedIpv4,
  isBlockedIpv6,
  safeFetch,
  validateMenuUrl,
} from '../src/safeFetch.js';

const PUBLIC_IP = '93.184.216.34';
const PUBLIC_IPV6 = '2606:2800:220:1:248:1893:25c8:1946';

/**
 * Starts a local HTTP server bound strictly to 127.0.0.1:0 (zero real internet)
 * and builds a requestImpl that forwards validated requests from safeFetch
 * directly to that local server while capturing outgoing options and headers.
 */
async function createLocalFakeNetwork(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const captured = [];

  const requestImpl = (opts, cb) => {
    captured.push({
      hostname: opts.hostname,
      port: opts.port,
      path: opts.path,
      headers: { ...opts.headers },
      agent: opts.agent,
      lookupFn: opts.agent?.options?.lookup ?? null,
    });
    return http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: opts.path,
        method: opts.method || 'GET',
        headers: {
          ...opts.headers,
          host: opts.hostname,
        },
        timeout: opts.timeout,
      },
      cb
    );
  };

  return { server, port, captured, requestImpl };
}

function makeFakeLookup(records) {
  return async () => records;
}

async function assertRefusedUrl(url) {
  assert.throws(
    () => validateMenuUrl(url),
    (err) => err instanceof SafeFetchError && err.code === 'REFUSED_URL',
    `Expected REFUSED_URL for ${JSON.stringify(url)}`
  );
}

// 1-14: Invalid schemes, lengths, credentials, ports, control chars, backslashes
test('safeFetch refuses non-string and empty URLs', async () => {
  await assertRefusedUrl(null);
  await assertRefusedUrl(undefined);
  await assertRefusedUrl(12345);
  await assertRefusedUrl('');
  await assertRefusedUrl('   ');
});

test('safeFetch refuses URLs longer than 2000 characters', async () => {
  const over = `https://example.com/${'a'.repeat(SAFE_FETCH_MAX_URL_LENGTH)}`;
  await assertRefusedUrl(over);
});

test('safeFetch refuses file: scheme', async () => {
  await assertRefusedUrl('file:///etc/passwd');
});

test('safeFetch refuses ftp: scheme', async () => {
  await assertRefusedUrl('ftp://example.com/menu.pdf');
});

test('safeFetch refuses gopher: scheme', async () => {
  await assertRefusedUrl('gopher://example.com/1');
});

test('safeFetch refuses javascript: scheme', async () => {
  await assertRefusedUrl('javascript:alert(1)');
});

test('safeFetch refuses data: scheme', async () => {
  await assertRefusedUrl('data:text/html,<h1>Hi</h1>');
});

test('safeFetch refuses username and password in URL', async () => {
  await assertRefusedUrl('https://user:pass@example.com/menu');
});

test('safeFetch refuses bare @ in authority', async () => {
  await assertRefusedUrl('https://@example.com/menu');
});

test('safeFetch refuses backslash in authority', async () => {
  await assertRefusedUrl('https://example.com\\@127.0.0.1/menu');
});

test('safeFetch refuses control characters and whitespace inside URL', async () => {
  await assertRefusedUrl('https://example.com/\r\nX-Injected: 1');
  await assertRefusedUrl('https://example.com/a b');
});

test('safeFetch refuses non-default http port 8080', async () => {
  await assertRefusedUrl('http://example.com:8080/menu');
});

test('safeFetch refuses non-default https port 8443', async () => {
  await assertRefusedUrl('https://example.com:8443/menu');
});

test('safeFetch refuses crossed default ports (http:443, https:80)', async () => {
  await assertRefusedUrl('http://example.com:443/menu');
  await assertRefusedUrl('https://example.com:80/menu');
});

test('safeFetch allows explicit default ports http:80 and https:443', () => {
  const httpRes = validateMenuUrl('http://example.com:80/menu');
  assert.equal(httpRes.port, 80);
  const httpsRes = validateMenuUrl('https://example.com:443/menu');
  assert.equal(httpsRes.port, 443);
});

// 16-24: Forbidden hostnames
test('safeFetch refuses localhost', async () => {
  await assertRefusedUrl('http://localhost/menu');
});

test('safeFetch refuses sub.localhost', async () => {
  await assertRefusedUrl('http://sub.localhost/menu');
});

test('safeFetch refuses localhost with trailing dot', async () => {
  await assertRefusedUrl('http://localhost./menu');
});

test('safeFetch refuses .local hostnames', async () => {
  await assertRefusedUrl('http://printer.local/menu');
});

test('safeFetch refuses .internal hostnames', async () => {
  await assertRefusedUrl('http://service.internal/menu');
});

test('safeFetch refuses metadata hostname', async () => {
  await assertRefusedUrl('http://metadata/computeMetadata/v1/');
});

test('safeFetch refuses metadata.google.internal', async () => {
  await assertRefusedUrl('http://metadata.google.internal/computeMetadata/v1/');
});

test('safeFetch refuses metadata.goog', async () => {
  await assertRefusedUrl('http://metadata.goog/computeMetadata/v1/');
});

test('safeFetch refuses instance-data hostname', async () => {
  await assertRefusedUrl('http://instance-data/latest/meta-data/');
});

// 25-30: Unusual numeric IP encodings
test('safeFetch refuses decimal integer IP host', async () => {
  await assertRefusedUrl('http://2130706433/');
});

test('safeFetch refuses hex integer IP host', async () => {
  await assertRefusedUrl('http://0x7f000001/');
});

test('safeFetch refuses octal integer IP host', async () => {
  await assertRefusedUrl('http://017700000001/');
});

test('safeFetch refuses octal dotted IPv4 host', async () => {
  await assertRefusedUrl('http://0177.0.0.1/');
  await assertRefusedUrl('http://010.0.0.1/');
});

test('safeFetch refuses hex dotted IPv4 host', async () => {
  await assertRefusedUrl('http://0x7f.0x0.0x0.0x1/');
});

test('safeFetch refuses shortened 2-part and 3-part IPv4 hosts', async () => {
  await assertRefusedUrl('http://127.1/');
  await assertRefusedUrl('http://192.168.1/');
});

// 31-42: IPv4 blocked ranges & positive boundary checks
test('isBlockedIpv4 blocks 0.0.0.0/8', () => {
  assert.equal(isBlockedIpv4('0.0.0.0'), true);
  assert.equal(isBlockedIpv4('0.1.2.3'), true);
});

test('isBlockedIpv4 blocks 10.0.0.0/8', () => {
  assert.equal(isBlockedIpv4('10.0.0.1'), true);
  assert.equal(isBlockedIpv4('10.255.255.254'), true);
});

test('isBlockedIpv4 blocks carrier-grade NAT 100.64.0.0/10 and allows boundaries', () => {
  assert.equal(isBlockedIpv4('100.64.0.1'), true);
  assert.equal(isBlockedIpv4('100.127.255.254'), true);
  assert.equal(isBlockedIpv4('100.63.255.255'), false);
  assert.equal(isBlockedIpv4('100.128.0.1'), false);
});

test('isBlockedIpv4 blocks loopback 127.0.0.0/8', () => {
  assert.equal(isBlockedIpv4('127.0.0.1'), true);
  assert.equal(isBlockedIpv4('127.255.255.254'), true);
});

test('isBlockedIpv4 blocks link-local and cloud metadata 169.254.0.0/16', () => {
  assert.equal(isBlockedIpv4('169.254.169.254'), true);
  assert.equal(isBlockedIpv4('169.254.0.1'), true);
});

test('isBlockedIpv4 blocks 172.16.0.0/12 and allows boundaries', () => {
  assert.equal(isBlockedIpv4('172.16.0.1'), true);
  assert.equal(isBlockedIpv4('172.31.255.254'), true);
  assert.equal(isBlockedIpv4('172.15.255.255'), false);
  assert.equal(isBlockedIpv4('172.32.0.1'), false);
});

test('isBlockedIpv4 blocks 192.168.0.0/16', () => {
  assert.equal(isBlockedIpv4('192.168.0.1'), true);
  assert.equal(isBlockedIpv4('192.168.255.254'), true);
});

test('isBlockedIpv4 blocks TEST-NET and benchmarking ranges', () => {
  assert.equal(isBlockedIpv4('192.0.0.1'), true);
  assert.equal(isBlockedIpv4('192.0.2.1'), true);
  assert.equal(isBlockedIpv4('192.88.99.1'), true);
  assert.equal(isBlockedIpv4('198.18.0.1'), true);
  assert.equal(isBlockedIpv4('198.51.100.1'), true);
  assert.equal(isBlockedIpv4('203.0.113.1'), true);
});

test('isBlockedIpv4 blocks multicast 224.0.0.0/4 and reserved 240.0.0.0/4', () => {
  assert.equal(isBlockedIpv4('224.0.0.1'), true);
  assert.equal(isBlockedIpv4('239.255.255.250'), true);
  assert.equal(isBlockedIpv4('240.0.0.1'), true);
  assert.equal(isBlockedIpv4('255.255.255.255'), true);
});

test('isBlockedIpv4 allows public IPv4 addresses', () => {
  assert.equal(isBlockedIpv4(PUBLIC_IP), false);
  assert.equal(isBlockedIpv4('1.1.1.1'), false);
  assert.equal(isBlockedIpv4('8.8.8.8'), false);
});

// 41-48: IPv6 blocked ranges & IPv4-inside-IPv6
test('isBlockedIpv6 blocks unspecified :: and loopback ::1', () => {
  assert.equal(isBlockedIpv6('::'), true);
  assert.equal(isBlockedIpv6('::1'), true);
});

test('isBlockedIpv6 blocks link-local fe80::/10 and zone IDs', () => {
  assert.equal(isBlockedIpv6('fe80::1'), true);
  assert.equal(isBlockedIpv6('fe80::1%eth0'), true);
  assert.equal(isBlockedIp('fe80::1%en0'), true);
});

test('isBlockedIpv6 blocks ULA fc00::/7 and multicast ff00::/8', () => {
  assert.equal(isBlockedIpv6('fc00::1'), true);
  assert.equal(isBlockedIpv6('fd12:3456:789a::1'), true);
  assert.equal(isBlockedIpv6('ff02::1'), true);
});

test('isBlockedIpv6 blocks IPv4-mapped IPv6 for private/metadata addresses', () => {
  assert.equal(isBlockedIpv6('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpv6('::ffff:169.254.169.254'), true);
  assert.equal(isBlockedIpv6('::ffff:10.0.0.1'), true);
  assert.equal(isBlockedIpv6('::ffff:192.168.1.1'), true);
  assert.equal(isBlockedIpv6('::ffff:7f00:1'), true);
});

test('isBlockedIpv6 blocks IPv4-compatible, NAT64, 6to4, Teredo, and documentation prefixes', () => {
  assert.equal(isBlockedIpv6('::127.0.0.1'), true);
  assert.equal(isBlockedIpv6('64:ff9b::169.254.169.254'), true);
  assert.equal(isBlockedIpv6('2002:7f00:0001::1'), true);
  assert.equal(isBlockedIpv6('2001:db8::1'), true);
  assert.equal(isBlockedIpv6('2001::1'), true);
});

test('isBlockedIpv6 allows global unicast public IPv6', () => {
  assert.equal(isBlockedIpv6(PUBLIC_IPV6), false);
});

test('validateMenuUrl refuses literal private IPv4 and IPv6 URLs', async () => {
  await assertRefusedUrl('http://127.0.0.1/menu');
  await assertRefusedUrl('http://169.254.169.254/latest/meta-data/');
  await assertRefusedUrl('http://10.0.0.5/menu');
  await assertRefusedUrl('http://[::1]/menu');
  await assertRefusedUrl('http://[::ffff:127.0.0.1]/menu');
  await assertRefusedUrl('http://[::ffff:7f00:1]/menu');
});

// 49-52: DNS resolution & pinning (including DNS rebinding defense)
test('safeFetch refuses hostname that resolves to private IP', async (t) => {
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h1>Should not reach</h1>');
  });

  await assert.rejects(
    () =>
      safeFetch('https://menu.example.com/', {
        lookup: makeFakeLookup([{ address: '10.0.0.8', family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'REFUSED_URL'
  );
  assert.equal(net.captured.length, 0);
});

test('safeFetch refuses hostname resolving to mixed public and private IPs', async (t) => {
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h1>Should not reach</h1>');
  });

  await assert.rejects(
    () =>
      safeFetch('https://dual.example.com/', {
        lookup: makeFakeLookup([
          { address: PUBLIC_IP, family: 4 },
          { address: '169.254.169.254', family: 4 },
        ]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'REFUSED_URL'
  );
  assert.equal(net.captured.length, 0);
});

test('safeFetch pins DNS lookup so DNS rebinding between check and connect cannot switch IP', async (t) => {
  let lookupCalls = 0;
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h1>Menu</h1>');
  });

  const rebindingLookup = async () => {
    lookupCalls += 1;
    // First call (validation) returns public IP; any subsequent call would return metadata IP
    return [{ address: lookupCalls === 1 ? PUBLIC_IP : '169.254.169.254', family: 4 }];
  };

  const result = await safeFetch('https://rebind.example.com/menu', {
    lookup: rebindingLookup,
    requestImpl: net.requestImpl,
  });

  assert.equal(result.status, 200);
  assert.equal(lookupCalls, 1);
  assert.equal(net.captured.length, 1);
  const pinnedLookup = net.captured[0].lookupFn;
  assert.equal(typeof pinnedLookup, 'function');

  // Verify pinned lookup returns the checked PUBLIC_IP for both { all: true } and single callback forms
  const single = await new Promise((resolve, reject) => {
    pinnedLookup('rebind.example.com', {}, (err, addr, fam) =>
      err ? reject(err) : resolve({ addr, fam })
    );
  });
  assert.deepEqual(single, { addr: PUBLIC_IP, fam: 4 });

  const all = await new Promise((resolve, reject) => {
    pinnedLookup('rebind.example.com', { all: true }, (err, list) =>
      err ? reject(err) : resolve(list)
    );
  });
  assert.deepEqual(all, [{ address: PUBLIC_IP, family: 4 }]);
});

test('safeFetch returns LINK_FETCH_FAILED when DNS fails', async () => {
  await assert.rejects(
    () =>
      safeFetch('https://missing.example.com/', {
        lookup: async () => {
          throw new Error('ENOTFOUND secret-internal-detail');
        },
      }),
    (err) =>
      err instanceof SafeFetchError &&
      err.code === 'LINK_FETCH_FAILED' &&
      !err.message.includes('missing.example.com') &&
      !err.message.includes('secret-internal-detail')
  );
});

// 53-60: Redirects
test('safeFetch follows up to 3 valid redirects', async (t) => {
  const net = await createLocalFakeNetwork(t, (req, res) => {
    if (req.url === '/r0') {
      res.writeHead(301, { Location: '/r1' });
      res.end();
      return;
    }
    if (req.url === '/r1') {
      res.writeHead(302, { Location: '/r2' });
      res.end();
      return;
    }
    if (req.url === '/r2') {
      res.writeHead(307, { Location: '/final' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h1>Final menu</h1>');
  });

  const result = await safeFetch('https://menu.example.com/r0', {
    lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
    requestImpl: net.requestImpl,
  });

  assert.equal(result.status, 200);
  assert.equal(result.kind, 'html');
  assert.equal(result.finalUrl, 'https://menu.example.com/final');
  assert.equal(net.captured.length, 4);
});

test('safeFetch refuses 4th redirect', async (t) => {
  const net = await createLocalFakeNetwork(t, (req, res) => {
    const num = Number((req.url || '/r0').slice(2));
    res.writeHead(302, { Location: `/r${num + 1}` });
    res.end();
  });

  await assert.rejects(
    () =>
      safeFetch('https://menu.example.com/r0', {
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'TOO_MANY_REDIRECTS'
  );
});

test('safeFetch detects redirect loop immediately', async (t) => {
  const net = await createLocalFakeNetwork(t, (req, res) => {
    res.writeHead(302, { Location: req.url === '/a' ? '/b' : '/a' });
    res.end();
  });

  await assert.rejects(
    () =>
      safeFetch('https://menu.example.com/a', {
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'TOO_MANY_REDIRECTS'
  );
});

test('safeFetch refuses redirects to private IPs, metadata, localhost, non-default ports, and file:', async (t) => {
  const targets = [
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1/admin',
    'http://localhost/secret',
    'https://menu.example.com:8080/internal',
    'file:///etc/passwd',
  ];

  for (const location of targets) {
    const net = await createLocalFakeNetwork(t, (_req, res) => {
      res.writeHead(302, { Location: location });
      res.end();
    });

    await assert.rejects(
      () =>
        safeFetch('https://menu.example.com/start', {
          lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
          requestImpl: net.requestImpl,
        }),
      (err) => err instanceof SafeFetchError && err.code === 'REFUSED_URL',
      `Expected redirect to ${location} to be refused`
    );
    assert.equal(net.captured.length, 1);
  }
});

// 61-68: Slow server, endless body, size caps, zip bomb, content types, header hygiene
test('safeFetch times out on slow headers', async (t) => {
  const net = await createLocalFakeNetwork(t, (_req, _res) => {
    // Intentionally never respond
  });

  await assert.rejects(
    () =>
      safeFetch('https://slow.example.com/', {
        timeoutMs: 120,
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'TIMEOUT'
  );
});

test('safeFetch times out on slow trickle body', async (t) => {
  const timers = [];
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.write('<html>');
    const id = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(' ');
      }
    }, 50);
    timers.push(id);
    res.on('close', () => clearInterval(id));
  });
  t.after(() => timers.forEach(clearInterval));

  await assert.rejects(
    () =>
      safeFetch('https://trickle.example.com/', {
        timeoutMs: 150,
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'TIMEOUT'
  );
});

test('safeFetch aborts endless HTML body past 3 MB limit', async (t) => {
  const chunk = Buffer.alloc(64 * 1024, 'a');
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    let sent = 0;
    const pump = () => {
      while (sent <= SAFE_FETCH_MAX_PAGE_BYTES + 1024 * 1024 && !res.destroyed) {
        sent += chunk.length;
        if (!res.write(chunk)) {
          res.once('drain', pump);
          return;
        }
      }
      if (!res.destroyed) res.end();
    };
    pump();
  });

  await assert.rejects(
    () =>
      safeFetch('https://huge.example.com/', {
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'BODY_TOO_LARGE'
  );
});

test('safeFetch allows PDF larger than 3 MB up to 10 MB', async (t) => {
  const pdfPrefix = Buffer.from('%PDF-1.4\n');
  const bodySize = SAFE_FETCH_MAX_PAGE_BYTES + 200_000;
  const pdfBody = Buffer.alloc(bodySize, 0x20);
  pdfPrefix.copy(pdfBody);

  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/pdf' });
    res.end(pdfBody);
  });

  const result = await safeFetch('https://menu.example.com/weekly.pdf', {
    lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
    requestImpl: net.requestImpl,
  });

  assert.equal(result.kind, 'pdf');
  assert.equal(result.buffer.length, bodySize);
  assert.ok(result.buffer.length < SAFE_FETCH_MAX_BINARY_BYTES);
});

test('safeFetch aborts gzip zip bomb during decompression', async (t) => {
  // Compress 4 MB of zeros (only a few KB on wire, > 3 MB after gunzip)
  const bomb = zlib.gzipSync(Buffer.alloc(SAFE_FETCH_MAX_PAGE_BYTES + 1024 * 1024, 0x41));
  assert.ok(bomb.length < 100_000);

  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Encoding': 'gzip',
    });
    res.end(bomb);
  });

  await assert.rejects(
    () =>
      safeFetch('https://bomb.example.com/', {
        lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
        requestImpl: net.requestImpl,
      }),
    (err) => err instanceof SafeFetchError && err.code === 'BODY_TOO_LARGE'
  );
});

test('safeFetch rejects wrong content types and non-binary octet-stream', async (t) => {
  const badTypes = [
    { ct: 'video/mp4', body: Buffer.from('fake-video') },
    { ct: 'application/zip', body: Buffer.from('PK\x03\x04fake') },
    { ct: 'application/javascript', body: Buffer.from('console.log(1)') },
    { ct: 'application/octet-stream', body: Buffer.from('not-a-pdf-or-image-bytes') },
  ];

  for (const { ct, body } of badTypes) {
    const net = await createLocalFakeNetwork(t, (_req, res) => {
      res.writeHead(200, { 'Content-Type': ct });
      res.end(body);
    });

    await assert.rejects(
      () =>
        safeFetch('https://bad.example.com/file', {
          lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
          requestImpl: net.requestImpl,
        }),
      (err) => err instanceof SafeFetchError && err.code === 'UNSUPPORTED_CONTENT_TYPE',
      `Expected UNSUPPORTED_CONTENT_TYPE for ${ct}`
    );
  }
});

test('safeFetch accepts valid PDF served as application/octet-stream', async (t) => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(pdf);
  });

  const result = await safeFetch('https://menu.example.com/download', {
    lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
    requestImpl: net.requestImpl,
  });

  assert.equal(result.kind, 'pdf');
  assert.equal(result.contentType, 'application/pdf');
});

test('safeFetch sends generic User-Agent and no Cookie or Referer headers', async (t) => {
  const net = await createLocalFakeNetwork(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Breakfast: Poha');
  });

  await safeFetch('https://menu.example.com/menu.txt', {
    lookup: makeFakeLookup([{ address: PUBLIC_IP, family: 4 }]),
    requestImpl: net.requestImpl,
  });

  const headers = net.captured[0].headers;
  assert.equal(headers['User-Agent'], SAFE_FETCH_USER_AGENT);
  assert.equal(headers.Cookie, undefined);
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.Referer, undefined);
  assert.equal(headers.referer, undefined);
});
