/// <reference types="vite/client" />
declare module 'virtual:texture-manifest' {
  const manifest: Record<'2k' | '4k' | '8k', string[]>;
  export default manifest;
}
