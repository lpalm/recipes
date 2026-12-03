import test from 'node:test';
import assert from 'node:assert/strict';

// Captures the app's HTML and UI events without a browser, layout engine or real device storage.
const element = () => ({
  innerHTML: '', value: '', style: { setProperty() {} }, dataset: {}, children: [], listeners: {},
  clientHeight: 800, scrollHeight: 0, offsetHeight: 0,
  addEventListener(name, handler) { this.listeners[name] = handler; },
  replaceWith(input) { this.replacement = input; }, focus() {}, select() {},
});

test('recipe screens use the selected portions, units and cooking step', async t => {
  const fixture = `T
portions 8
100 g cream, or {180 g} half-and-half
1300 g sauce, {2} small jars
1/8 tsp spice
1 can beans, {=15 oz} per can
10 g parsley
cream + sauce + spice + beans > mix: Add {2 to 3 tbsp} water. Heat for {=5 minutes}.
mix + parsley > garnish: Sprinkle with parsley.
garnish > serve: Serve warm.
serve > store: Refrigerate leftovers.`;
  const storage = new Map([['shopping', 'true']]);
  const nodes = new Map(), events = new Map();
  const node = key => { if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key); };
  const app = element();
  let html = '', ready;
  const loaded = new Promise(resolve => { ready = resolve; });
  Object.defineProperty(app, 'innerHTML', {
    get: () => html,
    set(value) { html = value; nodes.clear(); if (value.includes('id="search"')) ready(); },
  });
  app.querySelector = selector => node(selector);
  app.querySelectorAll = selector => {
    const attribute = selector.slice(1, -1);
    return [...html.matchAll(new RegExp(`${attribute}="([^"]+)"`, 'g'))].map(([, value]) => {
      const button = node(`${selector}/${value}`);
      button.dataset[attribute.slice(5)] = value;
      return button;
    });
  };
  globalThis.document = {
    getElementById: id => id === 'app' ? app : html.includes(`id="${id}"`) ? node(`#${id}`) : null,
    createElement: element, addEventListener: (name, handler) => events.set(name, handler), removeEventListener() {},
  };
  globalThis.window = { addEventListener: (name, handler) => events.set(name, handler) };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  globalThis.location = { hash: '#/' };
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  };
  globalThis.fetch = async url => new Response(url === 'recipes/index.txt' ? 'sample' : fixture);
  globalThis.setInterval = () => 0;
  await import('../app.js');
  await loaded;

  const navigate = hash => { location.hash = hash; events.get('hashchange')(); };
  const portions = value => {
    node('.portions').listeners.click();
    const input = node('.portions').replacement;
    input.value = String(value);
    input.listeners.change();
  };
  navigate('#/r/sample');
  portions(16);
  assert.equal(storage.get('portions/sample'), '16');
  assert.ok(html.includes('16 portions'));
  assert.ok(html.includes('<b>200 g</b><span>cream</span>'));
  assert.ok(html.includes('<b>200 g</b> cream</span>'));
  assert.ok(html.includes('<b>2.6 kg</b><span>sauce</span>'));
  navigate('#/r/sample/1');
  assert.ok(html.includes('<small>16 portions</small>'));
  assert.ok(html.includes('<b>200 g</b><span>cream<i>, or 360 g half-and-half</i>'));
  assert.ok(html.includes('<b>2.6 kg</b><span>sauce<i>, 4 small jars</i>'));
  assert.ok(html.includes('15 oz per can'));
  assert.ok(html.includes('Add 59.2 to 88.7 ml water. Heat for 5 minutes.'));
  assert.doesNotMatch(html, /[{}]/);

  navigate('#/r/sample');
  node('[data-units]/imperial').listeners.click();
  assert.ok(html.includes('<b>¼ tsp</b><span>spice</span>'));
  assert.ok(html.includes('<b>¼ tsp</b> spice</span>'));
  navigate('#/r/sample/1');
  assert.ok(html.includes('<b>¼ tsp</b><span>spice</span>'));
  assert.ok(html.includes('Add 4 to 6 tbsp water. Heat for 5 minutes.'));
  navigate('#/r/sample');
  portions(4);
  navigate('#/r/sample/1');
  assert.ok(html.includes('<small>4 portions</small>'));
  assert.ok(html.includes('<b>0.0625 tsp</b><span>spice</span>'));
  assert.ok(html.includes('1 small jars'));
  assert.ok(html.includes('15 oz per can'));

  await t.test('cooking screens list only ingredients added in the current step', () => {
    navigate('#/r/sample/2');
    assert.ok(html.includes('<span>parsley</span>'));
    assert.doesNotMatch(html, /\bmix\b/);
    navigate('#/r/sample/3');
    assert.ok(html.includes('Serve warm.'));
    assert.doesNotMatch(html, /<ul\b/);
  });

  await t.test('mostly horizontal swipes move one step in finger direction and consume the tap', () => {
    const swipe = (dx, dy, cancelable = true) => {
      app.listeners.touchstart({ touches: [{ clientX: 180, clientY: 200 }] });
      const end = Object.assign(new Event('touchend', { cancelable }), {
        changedTouches: [{ clientX: 180 + dx, clientY: 200 + dy }],
      });
      const before = location.hash;
      app.listeners.touchend(end);
      if (location.hash !== before) events.get('hashchange')();
      return end.defaultPrevented;
    };
    navigate('#/r/sample/3');
    swipe(160, 48, false);
    assert.equal(location.hash, '#/r/sample/4');
    assert.equal(swipe(160, 0), true);
    assert.equal(location.hash, '#/r/sample/4');
    assert.equal(swipe(-160, 0), true);
    assert.equal(location.hash, '#/r/sample/3');
    swipe(-160, -48, false);
    assert.equal(location.hash, '#/r/sample/2');
    assert.equal(swipe(70, 160), false);
    assert.equal(swipe(0, 0), false);
    assert.equal(location.hash, '#/r/sample/2');
  });

  await t.test('returning refreshes the open recipe and keeps the current step and scroll position', async () => {
    const resume = () => {
      document.visibilityState = 'visible';
      return events.get('visibilitychange')();
    };
    navigate('#/r/sample');
    node('[data-units]/metric').listeners.click();
    navigate('#/r/sample/1');
    assert.ok(html.includes('<b>50 g</b><span>cream'));

    const checks = [];
    globalThis.fetch = async (url, options) => {
      const check = Promise.withResolvers();
      checks.push(check);
      assert.equal(url, 'recipes/sample.txt');
      return options?.cache === 'no-cache' ? check.promise : new Response(fixture);
    };
    const first = resume();
    const second = resume();
    assert.equal(checks.length, 2);
    const updated = fixture.replace('100 g cream', '120 g cream').replace('Sprinkle with parsley.', 'Fold in the parsley.');
    navigate('#/r/sample/2');
    node('#step').scrollTop = 47;
    checks[1].resolve(new Response(updated));
    await second;
    assert.equal(location.hash, '#/r/sample/2');
    assert.ok(html.includes('Fold in the parsley.'));
    assert.ok(html.includes('<small>4 portions</small>'));
    assert.equal(node('#step').scrollTop, 47);
    checks[0].resolve(new Response(fixture));
    await first;
    navigate('#/r/sample/1');
    assert.ok(html.includes('<b>60 g</b><span>cream'));

    const unchangedStep = node('#step');
    const offline = resume();
    checks[2].reject(new TypeError('Offline'));
    await offline;
    assert.equal(node('#step'), unchangedStep);
    const same = resume();
    checks[3].resolve(new Response(updated));
    await same;
    assert.equal(node('#step'), unchangedStep);

    const leaving = resume();
    navigate('#/');
    node('#search').value = 'coffee';
    checks[4].resolve(new Response(fixture));
    await leaving;
    assert.equal(node('#search').value, 'coffee');
  });
});
