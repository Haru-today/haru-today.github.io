"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ROOT = "https://labdam.kr";
const LEGACY = "https://haru-today.github.io";
const SERVICES = "https://repodam.labdam.kr";
const WORKER = "https://labdam-free-approval.jleegenomics.workers.dev";
async function load() { return import("../scripts/check-public-root-handoff.mjs"); }
function fakeFetch(changes = {}) {
  return async (url, init) => {
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "manual");
    if (changes[url]) return changes[url];
    const u = new URL(url);
    if (u.origin === LEGACY && ["/", "/caffeine-atlas/", "/labinsight/app.js"].includes(u.pathname)) {
      return new Response(null, { status: 301, headers: { Location: ROOT + u.pathname + u.search } });
    }
    if (u.origin === ROOT && u.pathname === "/") {
      return new Response('<meta name="robots" content="index,follow"><link rel="canonical" href="https://labdam.kr/">' +
        '<h1 id="hero-title">검진 결과, <em>내 결과지 기준</em>으로 보세요</h1>' +
        '<a href="' + SERVICES + '/labinsight/">리포담</a><a href="' + SERVICES + '/prodam/">프로담</a>', { status: 200 });
    }
    if (u.origin === ROOT && u.pathname === "/labinsight/") {
      return new Response('<meta name="robots" content="noindex,nofollow">' +
        '<a href="' + WORKER + '/labinsight/">REPODAM</a>', { status: 200 });
    }
    if (u.origin === ROOT && u.pathname === "/labinsight/app.js") return new Response(null, { status: 404 });
    if (u.origin === ROOT && u.pathname.startsWith("/caffeine-atlas/")) return new Response("", { status: 200 });
    if (u.origin === SERVICES && ["/labinsight/", "/labinsight/report.html", "/prodam/", "/prodam/index.html"].includes(u.pathname)) {
      return new Response(null, { status: 303, headers: {
        Location: SERVICES + "/login.html?next=" + encodeURIComponent(u.pathname), "Cache-Control": "no-store"
      } });
    }
    if (u.origin === SERVICES && ["/labinsight/app.js", "/prodam/app.js", "/prodam/vendor/primer3/primer3-core.wasm"].includes(u.pathname)) {
      return new Response("", {status: 401, headers: {"Cache-Control": "private, no-store", "X-Robots-Tag": "noindex"}});
    }
    if (u.origin === WORKER && u.pathname === "/") return new Response(null,{status:303,headers:{Location:WORKER+'/login.html?next=%2Flabinsight%2F','Cache-Control':'no-store'}});
    if (u.origin === WORKER && u.pathname === "/labinsight/") return new Response(null, { status: 303,
      headers: { Location: WORKER + "/login.html?next=%2Flabinsight%2F", "Cache-Control": "no-store" }
    });
    if (u.origin === WORKER && u.pathname === "/labinsight/app.js") return new Response("", {
      status: 401, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" }
    });
    if ([WORKER, SERVICES].includes(u.origin) && u.pathname === "/login.html") return new Response("", { status: 200, headers: { "X-Robots-Tag": "noindex, nofollow" } });
    throw Error("Unexpected route");
  };
}
test("root homepage, private Worker and Caffeine public demo all pass anonymous checks", async () => {
  const { inspectPublicEntry, CHECKS } = await load();
  assert.equal(CHECKS.length, 22);
  const a = await inspectPublicEntry(fakeFetch());
  assert.equal(a.ok, true, JSON.stringify(a.results.filter(x => !x.ok)));
});
test("protected services reject anonymous asset access and preserve each login destination", async () => {
  const { inspectPublicEntry } = await load();
  const a = await inspectPublicEntry(fakeFetch({
    [SERVICES + "/prodam/"]: new Response(null, {status: 303, headers: {
      Location: SERVICES + "/login.html?next=%2Flabinsight%2F", "Cache-Control": "no-store"
    }}),
    [SERVICES + "/labinsight/"]: new Response(null, {status: 200}),
    [SERVICES + "/prodam/app.js"]: new Response(null, {status: 200}),
    [SERVICES + "/labinsight/app.js"]: new Response(null, {status: 200})
  }));
  assert.equal(a.ok, false);
  assert.deepEqual(a.results.filter(r => !r.ok).map(r => r.path),
    ["/labinsight/", "/prodam/", "/labinsight/app.js", "/prodam/app.js"]);
});
test("a root that is not the LABDAM homepage is detected, even if Worker itself is secure", async () => {
  const { inspectPublicEntry } = await load();
  const a = await inspectPublicEntry(fakeFetch({
    [ROOT + "/"]: new Response('<main>old portal</main>', { status: 200 })
  }));
  assert.equal(a.ok, false);
  assert.equal(a.results[0].detail, "public-root-home-mismatch");
});
test("a homepage noindex header blocks the search-entry audit", async () => {
  const { inspectPublicEntry } = await load();
  const body = '<meta name="robots" content="index,follow"><link rel="canonical" href="https://labdam.kr/">' +
    '<h1>검진 결과, 내 결과지 기준으로 보세요</h1><a href="' + SERVICES + '/labinsight/">리포담</a><a href="' + SERVICES + '/prodam/">프로담</a>';
  const a = await inspectPublicEntry(fakeFetch({ [ROOT + "/"]: new Response(body, { status: 200, headers: { "X-Robots-Tag": "noindex" } }) }));
  assert.equal(a.ok, false);
  assert.equal(a.results[0].detail, "public-root-home-mismatch");
});
test("an old QR redirect to the wrong destination fails", async () => {
  const { inspectPublicEntry } = await load();
  const a = await inspectPublicEntry(fakeFetch({
    [LEGACY + "/caffeine-atlas/"]: new Response(null, { status: 301, headers: { Location: ROOT + "/" } })
  }));
  assert.equal(a.ok, false);
  assert.equal(a.results.find(x => x.origin === "legacy" && x.path === "/caffeine-atlas/").detail, "legacy-redirect-mismatch");
});
test("a redirect that drops QR parameters fails", async () => {
  const { inspectPublicEntry } = await load();
  const a = await inspectPublicEntry(fakeFetch({
    [LEGACY + "/caffeine-atlas/?audit=qr"]: new Response(null, { status: 301, headers: { Location: ROOT + "/caffeine-atlas/" } })
  }));
  assert.equal(a.ok, false);
  assert.equal(a.results.find(x => x.path === "/caffeine-atlas/?audit=qr").detail, "legacy-redirect-mismatch");
});
test("private file exposure and Caffeine QR regression fail independently", async () => {
  const { inspectPublicEntry } = await load();
  const a = await inspectPublicEntry(fakeFetch({
    [WORKER + "/labinsight/app.js"]: new Response("leak", { status: 200 }),
    [ROOT + "/caffeine-atlas/caffeine-sensitivity-app/index.html"]: new Response(null, { status: 404 })
  }));
  assert.equal(a.ok, false);
  assert.equal(a.results.filter(x => !x.ok).length, 2);
  assert.doesNotMatch(JSON.stringify(a), /leak/);
});


test("scheduled public-root guard runs daily without credentials, writes or deployments", () => {
  const fs = require("node:fs");
  const src = fs.readFileSync(".github/workflows/public-root-handoff-audit.yml", "utf8");
  assert.match(src, /schedule:\s*\n\s*- cron: '17 23 \* \* \*'/);
  assert.match(src, /workflow_dispatch:/);
  assert.match(src, /contents: read/);
  assert.match(src, /run: node scripts\/check-public-root-handoff\.mjs/);
  assert.doesNotMatch(src, /wrangler|CLOUDFLARE_API_TOKEN|secrets\.|(?:POST|PUT|DELETE) /);
});

test("real homepage and safe JSON-LD pass, unsafe scripts and wrong headings fail", async () => {
  const fs = require("node:fs");
  const { inspectPublicEntry } = await load();
  const actual = fs.readFileSync("index.html", "utf8");
  assert.equal((await inspectPublicEntry(fakeFetch({[ROOT + "/"]: new Response(actual)}))).ok, true);
  for (const bad of [
    actual.replaceAll(SERVICES + "/prodam/", "/prodam/"),
    actual.replaceAll(SERVICES + "/labinsight/", "/labinsight/"),
    actual.replace('검진 결과를 이해하는 시작<br>담이를 준비하고 있어요', '검진 결과를 이해하는 시작<br>다른 시작'),
    actual.replace('<br>담이를 준비하고 있어요', '<br hidden>담이를 준비하고 있어요'),
    actual.replace('</head>', '<script src="/bad.js"></script></head>'),
    actual.replace('</script>', '</script x>'),
    actual.replace('type="application/ld+json"', 'type="application/ld+json" src="/bad.js"'),
    actual.replace('"name":"랩담"', '"name":"랩담","name":"랩담"'),
    actual.replace('<br>담이를 준비하고 있어요', '<br><em>담이를 준비하고 있어요</em>'),
    actual.replace('sha256-V0aAiArbW7z5WQSdaoeyTzFDU+l3UhG3UJfcZB8Ik8w=', 'sha256-tampered'),
    actual.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';"),
    actual.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "<!-- connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none' -->"),
    actual.replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>)/, '<!--$1-->'),
    actual.replace('<meta http-equiv="Content-Security-Policy"', '<div></div><meta http-equiv="Content-Security-Policy"'),
    actual.replace('</body>', '<img/onerror=alert(1) src=x></body>'),
    actual.replace('</body>', '<img src="x"onerror=alert(1)></body>'),
    actual.replace('</head>', '<meta http-equiv="refresh" content="0;url=https://example.invalid"></head>'),
    actual.replace('</head>', '<form></form></head>'),
    actual.replace('name="robots" content="index,follow"', 'name="robots" content="noindex"')
  ]) {
    const result = await inspectPublicEntry(fakeFetch({[ROOT + "/"]: new Response(bad)}));
    assert.equal(result.ok, false);
    assert.equal(result.results[0].detail, "public-root-home-mismatch");
  }
});
