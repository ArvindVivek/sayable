// Lucide icons are bundled as SVG text (esbuild "text" loader) and inlined, so the popup needs no network.
declare module "*.svg" {
  const svg: string;
  export default svg;
}
