# 啟用觀測站自動取檔

## 更新已部署的取檔函式（版本 3，修正 2）

開啟既有的 [mops-report 函式](https://supabase.com/dashboard/project/rvpxpxcxrfksnjgrcknm/functions/mops-report)，進入 Code／編輯器，將 `index.ts` 全部替換成[版本 3 修正 2 單檔程式](https://raw.githubusercontent.com/ruichen0626/FinLens/main/supabase/mops-report-dashboard.ts?v=3-r2)，按 **Deploy updates**。Verify JWT 維持關閉。健康檢查應顯示 `version: 3`、`revision: 2`、`partBytes: 65536`；Supabase 上的 `rangeTransport` 應為 `http1-preserve-case`。

修正 2 處理原站對 `Range` 標頭大小寫的相容性問題。Deno 的 fetch 會將標頭名稱轉成小寫，原站因此回傳整份 PDF。分段傳輸改用只連線固定觀測站的 HTTPS／HTTP/1.1 連線，保留 `Range` 格式，限制回應標頭 32 KiB、本文 64 KiB，並維持逾時、取消、憑證驗證與檔案版本核對；來源拒絕存取或限制速率時仍停止。

此流程適用於所選公司，不限特定代碼。辨識名稱包含「合併財報」、「合併財務報告／報表」、「母子公司合併報表」等舊制名稱，例如南亞科民國 100 年的 `201104_2408_A02.pdf`。金控等有母子公司選擇頁的查詢，會攜帶原站表單的 `check2858=Y`，取得使用者所選公司自己的報表，不改抓子公司或母公司個別財報。

舊版一次下載完整 PDF，遇到原站傳輸緩慢容易逾時。新版先核對公司、年度、中文合併財報與申報版本，再取得固定的原站 PDF 路徑，以 64 KiB 小分段下載；瀏覽器最多同時請求 2 段，顯示已下載百分比與大小。只重試失敗的一段（最多 3 次），不會重抓已完成部分。每段函式總等待上限 50 秒，PDF 傳輸上限 20 秒；瀏覽器整份下載總等待上限 15 分鐘，包含本文停住的情況，也支援取消。小分段會增加函式呼叫次數，但不需要新增付費主機或資料表。

每段必須回傳 HTTP 206、正確的 Content-Range、總位元組數與相同 ETag／Last-Modified，並再次核對清單的檔名、申報時間與大小；只接受固定觀測站上的對應 PDF 路徑。原站拒絕連線、限制速率、取消、檔案版本或內容範圍不符時，不會把部分 PDF 交給模型。全部收齊後，才交由既有 PDF.js 擷取文字、計算原始檔 SHA-256 並執行原始 SGD 模型。

財報 PDF 不寫入 Supabase 資料庫或 Storage，也不寫入 localStorage 或 IndexedDB。25 MB 是單份文件大小限制；成功 PDF 在瀏覽器記憶體保留最多 5 分鐘、2 份、合計 32 MB，清單暫存 10 分鐘。服務仍保留原有整份 PDF API 供舊版客戶端使用，該路徑的下載限制不因分段流程改變。來源暫時不可用時仍會顯示錯誤，並可保留選項改用上傳。

## 首次建立函式

網站選擇公司、「西元財報年度」與「文件類型」後，會從公開資訊觀測站下載中文合併財報 PDF，再於瀏覽器內執行原始 SGD 模型。GitHub Pages 需要以下 Supabase Edge Function 協助取檔。

1. 開啟 [FinLens 專案的 Edge Functions](https://supabase.com/dashboard/project/rvpxpxcxrfksnjgrcknm/functions)。
2. 選擇 **Deploy a new function → Via Editor**。
3. 函式名稱設為 **`mops-report`**。
4. 開啟 [mops-report-dashboard.ts](https://github.com/ruichen0626/FinLens/blob/main/supabase/mops-report-dashboard.ts)，按 **Raw**，複製全部內容，取代編輯器 `index.ts` 的預設程式。
5. 按 **Deploy function**。
6. 進入這個函式的設定，將 **Verify JWT / Enforce JWT Verification** 關閉並儲存。這個函式只提供公開財報，不讀取會員資料；不需要填入任何 secret、service_role 或資料庫密碼。
7. 回到網站選擇公司與年度，按 **取得財報並分析**。

若使用 CLI，可在專案根目錄執行：

```powershell
supabase functions deploy mops-report --project-ref rvpxpxcxrfksnjgrcknm --no-verify-jwt
```

這個功能使用現有 Supabase Free 方案額度，不需要新增付費主機。[官方 Edge Functions 免費額度](https://supabase.com/docs/guides/functions/pricing)

目前支援年度／第四季的中文合併財報。兩者都對應觀測站第四季，不會以其他季度、個體財報或英文版替代。西元年會自動換算民國年；尚未申報、觀測站暫時不可用、超過 25 MB 或沒有可擷取文字時會顯示原因，仍可切換為上傳檔案或貼上文字。PDF 僅短暫保留於記憶體，不寫入 Storage 或會員資料庫。

維護者修改 `functions/_shared/mops.mjs` 後，執行 `node scripts/build-mops-function.mjs` 更新單檔部署版本。本機 Node.js 伺服器直接共用同一取檔程式，不需另外部署函式。

[Supabase 後台建立函式說明](https://supabase.com/docs/guides/functions/quickstart-dashboard)
