import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';

const laoFont = fileURLToPath(
  import.meta.resolve('@fontsource/noto-sans-lao/files/noto-sans-lao-lao-400-normal.woff'),
);
const latinFont = fileURLToPath(
  import.meta.resolve('@fontsource/noto-sans-lao/files/noto-sans-lao-latin-400-normal.woff'),
);

export function sampleInsurancePdf(data: {
  sourceSnapshot: string;
  sourceVersion: number;
  number: string;
  reference: string;
  insurer: string;
  product: string;
  termsVersion: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  premium: string;
  teletourStatus: string;
  verifyUrl: string;
}): Promise<Buffer> {
  const lines = [
    'DEMONSTRATION ONLY - NO COVERAGE OR OFFICIAL PERMIT',
    'SAMPLE - NO COVERAGE',
    `Source snapshot: ${data.sourceSnapshot} / v${data.sourceVersion}`,
    `Sample number: ${data.number}`,
    `Case reference: ${data.reference}`,
    `Risk-bearer placeholder: ${data.insurer}`,
    `Proposed package: ${data.product}`,
    `Requested travel: ${data.startDate} to ${data.endDate}`,
    `Insured list: ${data.travellerCount} synthetic traveller(s)`,
    `Illustrative premium: ${data.premium}`,
    `Proposal terms: ${data.termsVersion}`,
    `Insurance: SAMPLE_ONLY; TeleTour: ${data.teletourStatus}`,
    'No insurer bind, government approval, payment or coverage is proven by this PDF.',
    'This sample cannot be used as a policy, certificate, receipt or travel permit.',
    'Check the local sample status with the QR code. It has no external authority.',
  ];
  return renderSamplePdf(lines, data.verifyUrl);
}

export function sampleTeletourPdf(data: {
  sourceSnapshot: string;
  sourceVersion: number;
  number: string;
  reference: string;
  destination: string;
  startDate: string;
  endDate: string;
  travellerCount: number;
  tourismAt: string;
  securityAt: string;
  insuranceStatus: string;
  verifyUrl: string;
}): Promise<Buffer> {
  return renderSamplePdf(
    [
      'DEMONSTRATION ONLY - NO COVERAGE OR OFFICIAL PERMIT',
      'SAMPLE - NO PERMIT',
      `Source snapshot: ${data.sourceSnapshot} / v${data.sourceVersion}`,
      `Sample Telex number: ${data.number}`,
      `Case reference: ${data.reference}`,
      `Group destination: ${data.destination}`,
      `Travel dates: ${data.startDate} to ${data.endDate}`,
      `Group size: ${data.travellerCount} synthetic traveller(s)`,
      `MoCT: DEMO_APPROVED / ENDORSED ${data.tourismAt}`,
      `MoPS: DEMO_APPROVED / ENDORSED ${data.securityAt}`,
      `TeleTour: SAMPLE_ONLY; Insurance: ${data.insuranceStatus}`,
      'Local fee exercise: DEMO_FREE (0 LAK); no approved public fee is implied.',
      'This is not a ministry authorization, entry permit, insurance policy or receipt.',
      'Both signatures are simulated workflow actions without legal effect.',
    ],
    data.verifyUrl,
  );
}

function renderSamplePdf(lines: string[], verifyUrl?: string): Promise<Buffer> {
  const pdf = new PDFDocument({ size: [595, 842], margin: 0, pdfVersion: '1.4', compress: false });
  pdf.registerFont('Lao', laoFont);
  pdf.registerFont('Latin', latinFont);
  pdf.rect(36, 30, 523, 66).fill('#1a473b');
  lines.forEach((line, index) => {
    const y = index === 0 ? 44 : index === 1 ? 70 : 110 + (index - 2) * 28;
    const size = index === 0 ? 14 : index === 1 ? 17 : 11;
    pdf.fillColor(index < 2 ? '#ffffff' : '#1f332d').fontSize(size);
    let x = 46;
    for (const part of line.match(/[\u0E80-\u0EFF]+|[^\u0E80-\u0EFF]+/g) ?? []) {
      pdf.font(/[\u0E80-\u0EFF]/.test(part) ? 'Lao' : 'Latin');
      pdf.text(part, x, y, { lineBreak: false });
      x += pdf.widthOfString(part);
    }
  });
  if (verifyUrl) {
    const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: 'M' }).modules;
    const cell = 2.2;
    pdf.fillColor('#000000');
    for (let row = 0; row < qr.size; row++)
      for (let col = 0; col < qr.size; col++)
        if (qr.get(row, col))
          pdf.rect(420 + col * cell, 646 - (qr.size - row) * cell, cell, cell).fill();
    pdf.font('Latin').fontSize(8).text(verifyUrl, 46, 679, { lineBreak: false });
  }
  pdf
    .font('Latin')
    .fontSize(9)
    .text('SAMPLE DOCUMENT. Printed from a local simulator.', 46, 733, { lineBreak: false });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.end();
  });
}
