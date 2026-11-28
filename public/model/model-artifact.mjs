export async function fetchModelArtifact(url, sha256, fetcher = fetch, options) {
  if (!/^[a-f0-9]{64}$/.test(sha256 || '')) throw new Error('雲端模型缺少有效的 SHA-256 校驗碼。');
  const response = await fetcher(url, options);
  if (!response.ok) return response;
  const bytes = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
  if (hash !== sha256) throw new Error('模型檔案校驗失敗，請聯絡網站管理者。');
  return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/json' } });
}
