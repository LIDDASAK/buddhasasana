const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const catalogSource = source.slice(source.indexOf('function b64utf8('), source.indexOf('/* Send one file'));

function contextFor(contentsResponse, blobResponse) {
  const calls = [];
  const context = {
    atob,
    TextDecoder,
    normalize: value => value,
    defCat: () => ({ books: [] }),
    LS: { get: () => 'main' },
    gh: async path => {
      calls.push(path);
      if (path.startsWith('/contents/')) return contentsResponse;
      if (path.startsWith('/git/blobs/')) return blobResponse;
      throw new Error('Unexpected request: ' + path);
    }
  };
  vm.createContext(context);
  vm.runInContext(catalogSource, context);
  return { context, calls };
}

test('large catalogs are loaded through the Git Blob API', async () => {
  const catalog = { books: [{ id: 'large-book' }], cats: [] };
  const { context, calls } = contextFor(
    { sha: 'catalog-sha', size: 1053349, encoding: 'none', content: '' },
    { content: Buffer.from(JSON.stringify(catalog), 'utf8').toString('base64') }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(await context.ghCatalog())), catalog);
  assert.deepEqual(calls, [
    '/contents/catalog.json?ref=main',
    '/git/blobs/catalog-sha'
  ]);
});

test('small catalogs keep using inline Contents API data', async () => {
  const catalog = { books: [{ id: 'small-book' }], cats: [] };
  const { context, calls } = contextFor({
    sha: 'catalog-sha',
    content: Buffer.from(JSON.stringify(catalog), 'utf8').toString('base64')
  }, null);
  assert.deepEqual(JSON.parse(JSON.stringify(await context.ghCatalog())), catalog);
  assert.deepEqual(calls, ['/contents/catalog.json?ref=main']);
});

test('missing catalog content reports a useful error', async () => {
  const { context } = contextFor({ sha: 'missing-content', content: '' }, { content: '' });
  await assert.rejects(context.ghCatalog(), /catalog content is unavailable/);
});

test('owners can manage custom book categories and filter their books', () => {
  const elements = {
    '#cats': { innerHTML: '' },
    '#bq': { value: '' },
    '#bBody': { innerHTML: '', insertAdjacentHTML() {} }
  };
  const context = {
    C: {
      cats: [{ id: 'custom', name: { lo: 'Custom' } }],
      books: [
        { id: 'custom-book', t: 'Custom book', cat: 'custom', lang: 'en' },
        { id: 'other-book', t: 'Other book', lang: 'lo' }
      ]
    },
    BLANG: ['lo', 'th', 'en'],
    LANGK: { lo: 'Lao', th: 'Thai', en: 'English' },
    owner: true,
    IC: { globe: '' },
    bookLang: book => book.lang || 'lo',
    progPct: () => 0,
    coverHTML: () => '',
    bkFavHTML: () => '',
    bkDlHTML: () => '',
    setCard: () => '',
    emptyHTML: () => '',
    hydrate: () => {},
    esc: String,
    nm: name => name.lo,
    t: key => key,
    $: selector => elements[selector]
  };
  vm.createContext(context);
  const renderSource = source.slice(source.indexOf('function rBooks()'), source.indexOf('/* A PDF book'));
  vm.runInContext('let reo = false, catSel = "custom";\n' + renderSource, context);
  context.rBooks();
  assert.match(elements['#cats'].innerHTML, /data-c="\+"/);
  assert.match(elements['#cats'].innerHTML, /data-c="custom"/);
  assert.match(elements['#bBody'].innerHTML, /custom-book/);
  assert.doesNotMatch(elements['#bBody'].innerHTML, /other-book/);
});
