# Google Drive Server-Side Sync (rclone + GitHub Actions)

Workflow tự động server-side copy các thư mục Google Drive công khai sang tài khoản `gdrive-katou` mà không tốn băng thông máy cá nhân.

## Cách thêm thư mục mới sau này

### Cách A: Thêm vào danh sách chạy định kỳ hằng ngày (khuyên dùng cho folder nặng > 750 GB)
1. Mở file [`folders.txt`](./folders.txt) ngay trên GitHub → bấm nút **Edit** (hình cây bút).
2. Thêm 1 dòng mới theo dạng:
   ```text
   https://drive.google.com/drive/folders/<ID> | Tên thư mục muốn lưu
   ```
   *(Có thể dán nguyên link Google Drive hoặc chỉ dán Folder ID đều được.)*
3. Bấm **Commit changes**. Lịch hằng ngày (01:00 sáng giờ VN) hoặc lần bấm **Run workflow** tiếp theo sẽ tự động copy thư mục mới.

### Cách B: Copy nhanh 1 folder bất kỳ mà không cần sửa file
1. Vào tab **Actions → Sync Google Drive Folders → Run workflow**.
2. Dán link hoặc Folder ID vào ô **`custom_folder`**, nhập tên thư mục muốn lưu vào ô **`custom_name`** (có thể đổi thư mục gốc `dest_root` nếu muốn, mặc định là `NhacNAS`).
3. Bấm **Run workflow**.

## Lưu ý
- Trong `folders.txt`, chỉ dòng **bắt đầu** bằng `#` mới là ghi chú. Dấu `#` giữa dòng là một phần của tên thư mục (`Vol #1`).
- Một folder lỗi không chặn các folder sau; cuối lần chạy workflow vẫn báo đỏ.
- Tự dừng gọn khi chạm giới hạn **750 GB/ngày** của Google Drive và tự tiếp tục ở lần chạy hôm sau. Riêng folder copy 1 lần (Cách B) không có trong `folders.txt` thì không tự chạy tiếp: workflow báo đỏ và bạn cần chạy lại.
- Khi đã copy xong hết và không muốn chạy định kỳ nữa, vào **Actions → Sync Google Drive Folders → `...` → Disable workflow**.

## Web quản lý nội bộ (`web/`)
Dashboard Cloudflare Workers cho phép quản lý `folders.txt`, kích hoạt copy, xem tiến độ & hủy job ngay trên web (không cần vào GitHub Actions).

Web bắt buộc nằm sau Cloudflare Access. Trước khi deploy:
1. Tạo Access application cho domain của Worker và policy chỉ cho phép email của bạn.
2. Điền vào `web/wrangler.jsonc`: `ACCESS_TEAM_DOMAIN` (dạng `<team>.cloudflareaccess.com`) và `ACCESS_AUD` (Application Audience tag của application đó).

Thiếu hai giá trị này thì mọi API trả lỗi 503. Vì vậy `wrangler dev` ở máy cũng không gọi được API nếu không đi qua Access.

```bash
cd web
pnpm install
wrangler secret put GITHUB_TOKEN
pnpm run deploy
```
