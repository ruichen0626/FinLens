import { spawn } from 'node:child_process';

async function openBrowser(url) {
  // Pass the URL as an argument, never as shell command text.
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise((accept, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); accept(); });
  });
}

try {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error('請安裝 Node.js 22.13 以上版本：https://nodejs.org/');
  const { startApplication } = await import('./server.mjs');
  const { server, url } = await startApplication();
  const mobile = process.argv.includes('--mobile');
  const clientUrl = `${url}${mobile ? 'mobile/' : 'web/'}#/`;
  console.log(`${mobile ? '手機版' : '網頁版'}：${clientUrl}`);
  if (server) for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
  if (process.env.FINLENS_NO_BROWSER !== '1' && !process.argv.includes('--no-open')) {
    try { await openBrowser(clientUrl); }
    catch { console.log(`請在瀏覽器開啟：${clientUrl}`); }
  }
} catch (error) {
  console.error(`無法啟動財報透鏡：${error.message}`);
  process.exitCode = 1;
}
