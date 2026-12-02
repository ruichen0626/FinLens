# 啟用觀測站自動取檔

## 重新部署原始取檔版本

取檔來源與前後端流程已恢復為最初版本 `bf6bd37`；僅恢復取檔相關檔案，網站其他更新保留。

如果已經建立 `mops-report`，開啟 [這個函式](https://supabase.com/dashboard/project/rvpxpxcxrfksnjgrcknm/functions/mops-report)，進入 Code／編輯器，將 `index.ts` 全部替換成[原始版單檔程式](https://raw.githubusercontent.com/ruichen0626/FinLens/main/supabase/mops-report-dashboard.ts?v=original-1)，按 **Deploy updates**。Verify JWT 維持關閉。部署後健康檢查會回傳 `version: 1`；這表示已套用原始程式，不代表上游 PDF 一定能下載完成。

原始流程依序取得公司與年度的中文合併財報清單、原站提供的 PDF 下載連結，再一次下載完整 PDF。每次來源連線等待上限 45 秒，瀏覽器取檔等待上限 110 秒，不加入分段下載或自動重試。恢復此版本方便與最初成功下載時的行為比對；若來源現在傳輸緩慢或中斷，舊版仍可能逾時。

財報 PDF 不寫入 Supabase 資料庫或 Storage，只在取檔服務與瀏覽器記憶體處理。25 MB 是單份文件的大小限制，超過時會顯示檔案過大的訊息；「等待上限」則是下載連線逾時，兩者不同。清單暫存 10 分鐘以減少重複查詢。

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
