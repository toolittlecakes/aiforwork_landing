// Build and serve _site at http://127.0.0.1:4173, then run in a fresh BB headless session:
// bb browser-automation run <session> --script-file <absolute path to this file> --script-host <host> --timeout 120s --json
// All external requests are intercepted; no payment or analytics reaches production.
const assert = {
  equal(actual, expected) {
    if (actual !== expected) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  },
  ok(value, message = 'Assertion failed') {
    if (!value) throw new Error(message);
  },
};
const p = await browser.getPage('main');
await p.setViewport({ width: 1280, height: 900 });
const origin = 'http://127.0.0.1:4173';
const bankUrl = 'https://bank.test/checkout';
let promoReply = {};
let checkoutReply = {};
let promoDelivered = Promise.resolve();
const checkouts = [];
const reports = [];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Request-ID', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
await p.setRequestInterception(true);
const intercept = async request => {
  const url = new URL(request.url());
  if (url.origin === origin) return request.continue();
  if (url.href === bankUrl) return request.respond({ status: 200, contentType: 'text/html', body: '<h1>Mock bank: no payment</h1>' });
  if (url.origin !== 'https://pay.aiforwork.courses' || !['/v1/promo/check', '/v1/checkouts'].includes(url.pathname)) return request.abort();
  if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: cors });
  const isPromo = url.pathname === '/v1/promo/check';
  const reply = isPromo ? promoReply : checkoutReply;
  if (!isPromo) checkouts.push(JSON.parse(request.postData()));
  const deliver = async () => {
    if (reply.delay) await new Promise(resolve => setTimeout(resolve, reply.delay));
    if (reply.networkError) return request.abort('failed');
    return request.respond({ status: reply.status ?? 200, headers: cors, contentType: 'application/json', body: JSON.stringify(reply.body ?? (isPromo
      ? { amountMinor: 800000 }
      : { checkoutId: 'test-checkout', status: 'payment_link_created', paymentUrl: bankUrl })) });
  };
  const delivery = deliver();
  if (isPromo) promoDelivered = delivery;
  await delivery;
};
p.on('request', intercept);
await p.evaluateOnNewDocument(() => {
  window.paymentStages = [];
  window.addEventListener('payment:diagnostic', event => window.paymentStages.push(event.detail));
});
const state = () => p.evaluate(() => ({
  tariff: document.querySelector('#payment-modal-tariff').textContent.replace(/\s/g, ' '),
  status: document.querySelector('#payment-promo-status').textContent,
  statusVisible: !document.querySelector('#payment-promo-status').hidden && !document.querySelector('#payment-promo-wrap').hidden,
  blocked: document.querySelector('#payment-submit').disabled,
  readOnly: document.querySelector('input[name=promo]').readOnly,
  code: document.querySelector('input[name=promo]').value,
}));
const record = async name => reports.push({ name, ...await state() });
const open = async () => {
  await p.click('[data-payment-trigger]');
  await p.type('input[name=email]', 'promo-acceptance@example.test');
};
const fresh = async (search = '') => {
  promoReply = {};
  checkoutReply = {};
  await p.goto(origin + '/' + search, { waitUntil: 'domcontentloaded' });
};
const enter = async code => {
  if (await p.evaluate(() => document.querySelector('#payment-promo-wrap').hidden)) await p.click('#payment-promo-toggle');
  await p.click('input[name=promo]');
  await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control');
  await p.keyboard.press('Backspace');
  await p.type('input[name=promo]', code);
};
const apply = async () => {
  await p.click('#payment-promo-apply');
  await p.waitForFunction(() => !document.querySelector('#payment-promo-apply').disabled, { timeout: 14000 });
};
const noCheckout = async () => {
  assert.equal((await state()).blocked, true);
  const before = checkouts.length;
  const started = await p.evaluate(() => window.paymentStages.filter(event => event.operation === 'checkout' && event.event === 'request_started').length);
  // Exercise the submit-handler guard as well as the disabled button.
  await p.evaluate(() => document.querySelector('#payment-form').requestSubmit());
  assert.equal(await p.evaluate(() => window.paymentStages.filter(event => event.operation === 'checkout' && event.event === 'request_started').length), started);
  assert.equal(checkouts.length, before);
};
const pay = async code => {
  const before = checkouts.length;
  const current = await state();
  assert.equal(current.blocked, false);
  assert.ok(current.tariff.includes(code ? '8 000 ₽' : '10 000 ₽'), current.tariff);
  await p.click('#payment-submit');
  await p.waitForFunction(() => location.href === 'https://bank.test/checkout');
  assert.equal(checkouts.length, before + 1);
  assert.equal(checkouts.at(-1).promoCode, code);
  assert.equal(checkouts.at(-1).offerId, 'automarathon');
  reports.push({ name: 'mock checkout navigation', tariff: current.tariff, payload: checkouts.at(-1), destination: await p.url() });
};
try {
  await fresh(); await open();
  await record('ordinary purchase without promo'); await pay(undefined);

  await fresh(); await open(); await enter('RETRY');
  promoReply = { delay: 11000 };
  await p.click('#payment-promo-apply');
  assert.equal((await state()).readOnly, true);
  await p.click('input[name=promo]'); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.type('input[name=promo]', 'CHANGED');
  assert.equal((await state()).code, 'RETRY');
  await noCheckout();
  await p.waitForFunction(() => document.querySelector('#payment-promo-status').textContent.includes('Не удалось дождаться'), { timeout: 14000 });
  await promoDelivered;
  await noCheckout(); await record('HTTP 200 delayed 11s: timeout, late success ignored, editing locked');
  const timeoutEvent = await p.evaluate(() => window.paymentStages.find(event => event.operation === 'promo' && event.code === 'client.timeout'));
  assert.ok(timeoutEvent.durationMs >= 10000);
  await p.click('.payment-modal-close'); await p.click('[data-payment-trigger]');
  await noCheckout(); assert.equal((await state()).code, 'RETRY');
  promoReply = {}; await apply(); await record('successful retry'); await pay('RETRY');

  await fresh(); await open(); await enter('INVALID');
  promoReply = { status: 422, body: { error: { code: 'promo.invalid' } } };
  await apply(); await noCheckout(); await record('invalid promo');
  await p.click('#payment-promo-remove');
  assert.equal((await state()).code, '');
  await p.click('.payment-modal-close'); await p.click('[data-payment-trigger]');
  await record('explicit refusal survives reopening'); await pay(undefined);

  for (const reply of [{ status: 502, body: { error: { code: 'server.error' } } }, { networkError: true }]) {
    await fresh(); await open(); await enter('ERROR'); promoReply = reply;
    await apply(); await noCheckout(); await record(reply.networkError ? 'network error' : 'HTTP 502');
  }

  await fresh(); await open(); await enter('OLD'); await apply();
  await enter('NEW'); await noCheckout();
  assert.ok((await state()).tariff.includes('10 000 ₽'));
  promoReply = { status: 422, body: { error: { code: 'promo.invalid' } } };
  await apply(); await noCheckout(); await record('editing applied promo invalidates old discount');
  await enter(''); await noCheckout();
  await record('erasing code still requires explicit refusal');
  await p.click('#payment-promo-remove'); await pay(undefined);

  await fresh(); await open(); await enter('EXPIRED'); await apply();
  checkoutReply = { status: 422, body: { error: { code: 'promo.invalid' } } };
  await p.click('#payment-submit');
  await p.waitForFunction(() => document.querySelector('#payment-promo-status').textContent.includes('больше не действует'));
  await noCheckout(); assert.equal((await state()).code, 'EXPIRED');
  assert.equal(checkouts.at(-1).promoCode, 'EXPIRED');
  await record('checkout rejects expired promo: no silent full-price retry');
  await p.click('#payment-promo-remove'); checkoutReply = {}; await pay(undefined);

  // URL responses before and after opening/closing the modal must preserve the decision.
  await fresh(); promoReply = { status: 422, body: { error: { code: 'promo.invalid' } } };
  await p.goto(origin + '/?promo=URLINVALID', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelector('[data-promo-note]').textContent.includes('не действует'));
  await open(); await noCheckout(); await record('URL failure before modal opens');
  promoReply = {}; await apply(); await pay('URLINVALID');

  await fresh(); promoReply = { delay: 11000 };
  await p.goto(origin + '/?promo=URLTIMEOUT', { waitUntil: 'domcontentloaded' });
  await open(); await p.click('.payment-modal-close');
  await p.waitForFunction(() => document.querySelector('[data-promo-note]').classList.contains('is-error'), { timeout: 14000 });
  await promoDelivered;
  await p.click('[data-payment-trigger]'); await noCheckout(); await record('URL timeout while modal closed');
  await p.click('#payment-promo-remove'); await pay(undefined);

  await fresh(); promoReply = { delay: 1500 };
  await p.goto(origin + '/?promo=URLSUCCESS', { waitUntil: 'domcontentloaded' });
  await open(); await p.click('.payment-modal-close');
  await p.waitForFunction(() => document.querySelector('.price-card').classList.contains('has-promo'));
  await p.click('[data-payment-trigger]'); await record('URL success while modal closed'); await pay('URLSUCCESS');

  await fresh(); await open();
  checkoutReply = { delay: 21000 };
  const before = checkouts.length;
  await p.click('#payment-submit');
  await p.waitForFunction(() => document.querySelector('#payment-progress').textContent.includes('Ожидаем ответа'), { timeout: 5000 });
  await p.evaluate(() => document.querySelector('#payment-form').requestSubmit());
  assert.equal(checkouts.length, before + 1);
  assert.equal((await state()).readOnly, true);
  await p.waitForFunction(() => document.querySelector('#payment-form-error').textContent.includes('Не удалось дождаться'), { timeout: 22000 });
  await record('checkout slow feedback, duplicate blocked, timeout recovery');
  checkoutReply = {}; await pay(undefined);

  // Leave a reviewable error screen, including at mobile width.
  await fresh(); await p.setViewport({ width: 390, height: 844 }); await open(); await enter('REVIEW');
  promoReply = { status: 422, body: { error: { code: 'promo.invalid' } } };
  await apply(); await noCheckout();
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#payment-submit')).opacity), '0.5');
  console.log(JSON.stringify({ passed: true, reports, checkoutCount: checkouts.length }, null, 2));
} catch (error) {
  console.log(JSON.stringify({ passed: false, reports }, null, 2));
  throw error;
} finally {
  // Keep interception active until session close: even a late timer cannot reach production.
  await promoDelivered;
}
