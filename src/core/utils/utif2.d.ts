declare module 'utif2' {
  interface Page { t256: number[]; t257: number[] }
  const decoder: {
    decode(data: ArrayBuffer): Page[];
    decodeImage(data: ArrayBuffer, page: Page): void;
    toRGBA8(page: Page): Uint8Array;
  };
  export default decoder;
}
