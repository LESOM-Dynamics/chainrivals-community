declare module "*.sh" { const text: string; export default text; }
declare module "*.png" { const file: string; export default file; }
declare module "*.ico" { const file: string; export default file; }
declare module "*/Dockerfile" { const text: string; export default text; }
declare module "*/server.mjs" { const text: string; export default text; }
declare module "systray2";
declare module "*_release" { const file: string; export default file; }
declare module "*_release.exe" { const file: string; export default file; }
