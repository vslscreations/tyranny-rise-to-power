// Financial encounters must show the server-fixed investment quote before the player chooses
// (approved "quoted investment consent"). Uses a minimal fake DOM; the quote text comes from imap-rewards.js.
const test = require('node:test');
const assert = require('node:assert/strict');

globalThis.TyrannyIMapRewards = require('../imap/imap-rewards.js');
const { createEncounterView } = require('../imap/imap-encounter.js');

function fakeDocument() {
  class Node {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.textContent = '';
      this.className = ''; this.hidden = false; this.parent = null;
      this.classList = { add: () => {}, remove: () => {}, toggle: () => {} };
    }
    appendChild(c) { c.parent = this; this.children.push(c); return c; }
    append(...cs) { cs.forEach((c) => this.appendChild(c)); }
    replaceChildren(...cs) { this.children = []; cs.forEach((c) => this.appendChild(c)); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener() {}
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
    all() { return this.children.flatMap((c) => [c, ...c.all()]); }
    querySelector(sel) {
      const m = /^\[data-imap-enc="([^"]+)"\]$/.exec(sel);
      return m ? this.all().find((n) => n.attrs['data-imap-enc'] === m[1]) || null : null;
    }
  }
  return { createElement: (tag) => new Node(tag) };
}

function renderOpen(encounter) {
  const document = fakeDocument();
  const container = document.createElement('div');
  const view = createEncounterView({ document, container, manifest: () => null });
  view.render({ active: true, phase: 'open', encounter, selected: null, canConfirm: false });
  return view.element;
}

const financial = (investment) => ({
  id: 'f1', status: 'open', category: 'financial', kind: 'choice', title: 'Taco truck', body: 'Invest?',
  choices: [{ key: 'invest', label: 'Invest' }, { key: 'decline', label: 'Decline' }], investment,
});

test('financial encounter shows the eligible stake before the choices', () => {
  const panel = renderOpen(financial({ eligible: true, stake: '73', minimum_balance: '10' }));
  const quote = panel.querySelector('[data-imap-enc="investment-quote"]');
  assert.ok(quote, 'quote is rendered');
  assert.match(quote.textContent, /Stake: \$73\.00/);
  const card = panel.children[0];
  const quoteIndex = card.children.indexOf(quote);
  const choicesIndex = card.children.findIndex((n) => n.className === 'imap-enc-choices');
  assert.ok(quoteIndex >= 0 && quoteIndex < choicesIndex, 'quote appears before the choices');
});

test('ineligible financial encounter explains the minimum and that declining is allowed', () => {
  const panel = renderOpen(financial({ eligible: false, stake: null, minimum_balance: '10' }));
  const quote = panel.querySelector('[data-imap-enc="investment-quote"]');
  assert.match(quote.textContent, /at least \$10/);
  assert.match(quote.className, /is-ineligible/);
});

test('no quote for other categories or for financial encounters without server terms', () => {
  assert.equal(renderOpen(financial(undefined)).querySelector('[data-imap-enc="investment-quote"]'), null);
  const moral = { ...financial({ eligible: true, stake: '5', minimum_balance: '10' }), category: 'moral' };
  assert.equal(renderOpen(moral).querySelector('[data-imap-enc="investment-quote"]'), null);
});
