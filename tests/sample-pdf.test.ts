import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { sampleTeletourPdf } from '../server/sample-pdf.js';

test('sample Telex PDF keeps a Lao destination readable', async () => {
  const destination = '\u0ea5\u0eb2\u0ea7';
  const pdf = await sampleTeletourPdf({
    sourceSnapshot: 'synthetic-snapshot',
    sourceVersion: 1,
    number: 'SAMPLE-TELEX-00000001',
    reference: 'TEST-CASE',
    destination,
    startDate: '2026-12-01',
    endDate: '2026-12-02',
    travellerCount: 1,
    tourismAt: '2026-11-06T00:00:00Z',
    securityAt: '2026-11-06T00:00:00Z',
    insuranceStatus: 'NOT_PURCHASED',
    verifyUrl: 'http://127.0.0.1:5180/#tour/synthetic',
  });
  const loading = getDocument({ data: new Uint8Array(pdf) });
  try {
    const page = await (await loading.promise).getPage(1);
    const text = (await page.getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join('');
    assert.match(text, /SAMPLE - NO PERMIT/);
    assert.ok(text.includes(destination), 'Lao destination must survive PDF text extraction');
  } finally {
    await loading.destroy();
  }
});
