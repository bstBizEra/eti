import QRCode from 'qrcode';

const pdfText = (value: string) => value.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&');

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
}): Buffer {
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
}): Buffer {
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

function renderSamplePdf(lines: string[], verifyUrl?: string): Buffer {
  const content: string[] = ['0.10 0.28 0.23 rg', '36 746 523 60 re f', '1 1 1 rg'];
  lines.forEach((line, index) => {
    const y = index === 0 ? 784 : index === 1 ? 756 : 718 - (index - 2) * 28;
    const size = index === 0 ? 14 : index === 1 ? 17 : 11;
    if (index === 2) content.push('0.12 0.20 0.18 rg');
    content.push(`BT /F1 ${size} Tf 46 ${y} Td (${pdfText(line)}) Tj ET`);
  });
  if (verifyUrl) {
    const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: 'M' }).modules;
    const cell = 2.2;
    content.push('0 0 0 rg');
    for (let row = 0; row < qr.size; row++)
      for (let col = 0; col < qr.size; col++)
        if (qr.get(row, col))
          content.push(
            `${(420 + col * cell).toFixed(1)} ${(196 + (qr.size - 1 - row) * cell).toFixed(1)} ${cell} ${cell} re f`,
          );
    content.push(`BT /F1 8 Tf 46 155 Td (${pdfText(verifyUrl)}) Tj ET`);
  }
  content.push('BT /F1 9 Tf 46 100 Td (SAMPLE DOCUMENT. Printed from a local simulator.) Tj ET');
  const stream = content.join('\n') + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
