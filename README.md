# NhacNAS Drive Sync

Workflow tự động server-side copy 4 thư mục NhacNAS (~2.17 TiB / 56.110 file) sang `gdrive-katou:NhacNAS/` bằng `rclone` trên GitHub Actions.

## Danh sách thư mục
- `NHẠC TRỮ TÌNH MỚI` (`1Gyv6OID4pSM7MlhRb8AVIo3pOp9Gei2W`) — ~11.3 GiB
- `GIONG CA DE DOI` (`1YwZG2it7th3l9a-JL2iLxVKFf3aEAqVZ`) — ~14.6 GiB
- `M` (`1z_gUWvZMwHdElSGiriA4FFGas_4BFXWB`) — ~738 GiB
- `Lossless Musics` (`1KB8-kxt0QSpgBSQw4VMIQmYCGS3F2D2a`) — ~1.43 TiB

## Cách hoạt động
- Chạy tự động mỗi ngày lúc **01:00 sáng giờ VN** (`18:00 UTC`), hoặc bấm chạy thủ công tại tab **Actions → Sync NhacNAS to Google Drive → Run workflow**.
- Tự dừng gọn khi chạm giới hạn **750 GB/ngày** của Google Drive và tự tiếp tục phần còn lại ở lần chạy hôm sau.
- Khi đã copy xong toàn bộ (~2.17 TiB), vào **Actions → Sync NhacNAS to Google Drive → ... → Disable workflow** để tắt lịch chạy định kỳ.
