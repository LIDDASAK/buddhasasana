const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const formatSource = source.slice(source.indexOf('function formatRdBody('), source.indexOf('function openRdReader('));
const context = {
  esc: value => String(value ?? '').replace(/[&<>"']/g, char => '&#' + char.charCodeAt(0) + ';')
};
vm.createContext(context);
vm.runInContext(formatSource, context);

const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'catalog.json'), 'utf8'));
const target = catalog.readings.items.find(item => item.id === 'rimy9un9kk8n0i');

test('the seven Abhidhamma books use long-book paragraphs and centered headings', () => {
  const html = context.formatRdBody(target.body, true);
  assert.match(html, /^<div class="rr-long">/);
  assert.doesNotMatch(html, /rr-poem|rr-c1|rr-c2/);
  assert.doesNotMatch(html, /<p style=|&nbsp;|<strong/);
  const headings = [...html.matchAll(/<h3 class="rr-long-h">([^<]+)<\/h3>/g)].map(match => match[1]);
  assert.ok(headings.length >= 8);
  assert.match(headings[0], /7/);
  for (let i = 1; i <= 7; i++) assert.match(headings[i], new RegExp('^' + i + '\\.'));
  assert.ok((html.match(/class="rr-long-p"/g) || []).length >= 7);
});

test('HTML long-book sources retain strong and numbered headings', () => {
  const html = context.formatRdBody('<p style="text-align: center"><strong>Title</strong></p><p style="text-align: center">1. Section</p><p style="text-align: justify">Long&nbsp; body</p>', true);
  assert.equal((html.match(/class="rr-long-h"/g) || []).length, 2);
  assert.match(html, /<p class="rr-long-p">Long body<\/p>/);
});

test('ordinary two-part verses keep the existing two-column layout', () => {
  const html = context.formatRdBody('first  second\nthird  fourth');
  assert.match(html, /class="rr-poem"/);
  assert.equal((html.match(/class="rr-c1"/g) || []).length, 2);
  assert.equal((html.match(/class="rr-c2"/g) || []).length, 2);
});

test('plain long prose remains unchanged without the long-book option', () => {
  assert.equal(context.formatRdBody('one paragraph\n\nnext paragraph'), 'one paragraph\n\nnext paragraph');
});
