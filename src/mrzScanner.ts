/**
 * Provider-agnostic passport MRZ scanning (ADR-025). No OCR or scanning provider is chosen,
 * so the only implementation reports that scanning is not configured and the user types the
 * two lines instead. A future implementation must read the image on the device (or under an
 * accepted processor agreement) and return only the two text lines; the app never uploads
 * or stores the photo.
 */
export type MrzScanResult =
  | { status: 'read'; lines: [string, string] }
  | { status: 'not-configured' }
  | { status: 'unreadable' };

export interface MrzScanner {
  readonly configured: boolean;
  scan(image: Blob): Promise<MrzScanResult>;
}

export class NotConfiguredMrzScanner implements MrzScanner {
  readonly configured = false;
  async scan(_image: Blob): Promise<MrzScanResult> {
    return { status: 'not-configured' };
  }
}

/** The scanner the app uses. Swap here once a provider is accepted. */
export const mrzScanner: MrzScanner = new NotConfiguredMrzScanner();
