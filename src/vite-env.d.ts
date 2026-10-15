/// <reference types="vite/client" />

declare module 'saxen' {
  export class Parser {
    on(
      event: 'openTag',
      callback: (name: string, attributes: () => Record<string, string>) => void,
    ): this;
    on(event: 'error', callback: (error: Error) => void): this;
    parse(xml: string): void;
  }
}
