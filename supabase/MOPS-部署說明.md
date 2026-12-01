# 啟用觀測站自動取檔

## 更新已部署的取檔函式（版本 2）

如果已經建立 `mops-report`，開啟 [這個函式](https://supabase.com/dashboard/project/rvpxpxcxrfksnjgrcknm/functions/mops-report)，進入 Code／編輯器，將 `index.ts` 全部替換成[新版單檔程式](https://raw.githubusercontent.com/ruichen0626/FinLens/main/supabase/mops-report-dashboard.ts?v=2)，按 **Deploy updates**。Verify JWT 維持關閉。部署後健康檢查會回傳 `version: 2`。

新版分別處理清單查詢、取得下載連結、下載 PDF。暫時性連線錯誤最多嘗試 2 次，僅重試失敗階段；查無報表、類型或年度不符、超過檔案限制等情況不會改抓其他文件。函式整體等待上限 110 秒，瀏覽器包含傳輸與相容舊函式的等待上限 140 秒。這些上限也涵蓋回應本文停住、沒有結束傳輸的情況。

成功下載的公開 PDF 在瀏覽器與函式執行個體記憶體各保留最多 5 分鐘、2 份、合計 32 MB；檔名、上傳時間或檔案大小改變後，函式會使用不同版本的快取。清單維持暫存 10 分鐘。記憶體快取不保證跨執行個體命中，也不寫入 Storage、localStorage、IndexedDB 或會員資料庫。失敗畫面提供「開啟觀測站原始資料」與「改用上傳檔案」，並保留已選的公司、年度與文件類型。

原始觀測站若持續回應緩慢、拒絕連線或中斷傳輸，仍可能無法自動取檔；重試與快取可減少暫時性失敗及重複下載，但不能保證來源服務持續可用。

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
