import { readSheet } from 'read-excel-file/web-worker';
import { unzipSync } from 'fflate';
import { Parser } from 'saxen';

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  let limitMessage: string | null = null;
  try {
    let entries = 0;
    let expanded = 0;
    const names = new Set<string>();
    // shortcut: inspect ZIP metadata before parsing; replace this with streamed expansion if imports exceed 1,000 rows.
    const xmlFiles = unzipSync(new Uint8Array(event.data), {
      filter(file) {
        const directory = file.name.endsWith('/');
        if (
          names.has(file.name) ||
          (directory && (file.size !== 0 || file.originalSize !== 0)) ||
          (!directory && !/\.(?:xml|rels)$/i.test(file.name))
        ) {
          limitMessage = 'XLSX contains a duplicate or unsupported archive entry.';
          throw new Error(limitMessage);
        }
        names.add(file.name);
        entries++;
        expanded += file.originalSize;
        if (entries > 64 || file.originalSize > 2_000_000 || expanded > 4_000_000) {
          limitMessage = 'XLSX archive exceeds local expansion limits.';
          throw new Error('XLSX archive exceeds local limits.');
        }
        return !directory;
      },
    });
    for (const sheet of Object.values(xmlFiles)) {
      let rows = 0;
      let cells = 0;
      const parser = new Parser();
      parser.on('openTag', (tag, attributes) => {
        const name = tag.split(':').at(-1);
        if (name === 'row') {
          const values = attributes();
          const row = values.r;
          rows++;
          if (
            rows > 1001 ||
            Object.keys(values).some((key) => key !== 'r' && key.split(':').at(-1) === 'r') ||
            (row && (!/^\d+$/.test(row) || +row < 1 || +row > 1001))
          )
            limitMessage = 'XLSX row or column exceeds local limits.';
        } else if (name === 'c') {
          const values = attributes();
          const cell = values.r;
          cells++;
          const match = /^([A-D])([1-9]\d{0,3})$/.exec(cell ?? '');
          if (
            cells > 4004 ||
            Object.keys(values).some((key) => key !== 'r' && key.split(':').at(-1) === 'r') ||
            !match ||
            +match[2] > 1001
          )
            limitMessage = 'XLSX row or column exceeds local limits.';
        }
        if (limitMessage) throw new Error(limitMessage);
      });
      parser.on('error', (error) => {
        throw error;
      });
      parser.parse(new TextDecoder().decode(sheet));
    }
    if (!Object.keys(xmlFiles).length) throw new Error('No workbook XML found.');
    const data = await readSheet(event.data);
    if (data.length < 2 || data.length > 1001)
      throw new Error('XLSX must contain 1–1,000 traveller rows.');
    // Gender is an optional fifth column (H5): older four-column files still import.
    const headers = ['name', 'nationality', 'birthDate', 'documentNumber', 'gender'];
    const width = data[0].length;
    if (
      (width !== 4 && width !== 5) ||
      headers.slice(0, width).some((header, index) => data[0][index] !== header)
    )
      throw new Error('Use the template headers.');
    const csv = data
      .map((row, index) => {
        if (index > 0 && row.every((value) => value == null || value === '')) return '';
        if (row.length > width || row.length < 4 || (index > 0 && typeof row[3] !== 'string'))
          throw new Error('Every row needs four fields; format document numbers as text.');
        return [...row, ...Array(width - row.length).fill('')]
          .map((value) => {
            const text =
              value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '');
            return '"' + text.replaceAll('"', '""') + '"';
          })
          .join(',');
      })
      .join('\n');
    postMessage({ csv });
  } catch {
    postMessage({
      error:
        limitMessage ??
        'XLSX could not be read. Use the template, with document numbers formatted as text.',
    });
  }
};
