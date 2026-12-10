# Hướng dẫn cài và chạy

Dành cho người muốn tự cài hệ thống và xem thử. Không cần biết lập trình.

> **Lưu ý về văn bản pháp luật áp dụng.** Từ 01/7/2026 áp dụng Luật Xây dựng
> 135/2025/QH15 và các nghị định mới: NĐ 206/2026 (chi phí), 207/2026 (chất
> lượng), 210/2026 (hợp đồng), 217/2026 (quản lý dự án), thay thế NĐ 06/2021,
> 37/2015 và các văn bản cũ tương ứng. Hợp đồng ký trước 01/7/2026 vẫn theo
> chế độ cũ (hệ thống lưu `contracts.legal_regime`, từ migration `9999cc`).
> Mẫu biểu đang chờ luật sư rà soát (quyết định D3=b) nên nghĩa vụ cụ thể cần
> luật sư xác nhận — hướng dẫn này không phải tư vấn pháp lý.

---

## 1. Cần cài gì trước

| Cần | Phiên bản | Tải ở đâu |
|---|---|---|
| Node.js | 22 trở lên | <https://nodejs.org> |
| PostgreSQL | 16 trở lên | <https://www.postgresql.org/download/> |

Cài xong mở terminal (trên Windows dùng PowerShell), gõ:

```bash
node --version     # cần hiện v22.x trở lên
npm --version
psql --version     # cần hiện v16 trở lên
```

Ba dòng này phải chạy được thì mới đi tiếp được.

> **Nếu gõ `psql` mà báo không tìm thấy:** chưa cài PostgreSQL, hoặc đã cài nhưng
> chưa thêm thư mục bin của nó vào PATH. Cách sửa khác nhau theo hệ điều hành — xem
> [mục 6](#6-khi-gặp-lỗi).

---

## 2. Cài hệ thống

```bash
git clone https://github.com/TungLinhh/pmo-project-procore.git
cd pmo-project-procore
npm install
npm run setup
npm run dev
```

Bốn lệnh, xong là mở trình duyệt vào **http://localhost:5173**.

`npm run setup` mất khoảng **3 giây**. Nó tự làm ba việc:

1. Bật PostgreSQL
2. Tạo user và database cho hệ thống
3. Tạo bảng dữ liệu, **một** tenant và **một** tài khoản admin

Hệ thống **không nạp dữ liệu mẫu**. Sau khi cài, mọi màn nghiệp vụ đều trống — đó là
hành vi đúng. `npm run setup` chạy lại bao nhiêu lần cũng được, không làm hỏng dữ liệu.

---

## 3. Đăng nhập

Tài khoản đầu tiên do `npm run setup` tạo:

| Email | Mật khẩu |
|---|---|
| `admin@hbg.com` | `admin123` (mặc định) |

Đổi bằng biến môi trường trước khi chạy `npm run setup` nếu muốn khác:

```bash
ADMIN_EMAIL=quantri@congty.vn ADMIN_INITIAL_PASSWORD='mat-khau-manh' npm run setup
```

Không còn tài khoản mẫu `ceo@`, `pm@`, `site@`… Tạo thêm người dùng ở
**Cài đặt → Người dùng** (hoặc `POST /api/admin/users`) rồi gán vào dự án.

### Bắt đầu với dự án đầu tiên

Sau khi đăng nhập, hệ thống chưa có dự án nào. Vào **Dữ liệu → Dự án** để tạo dự án
đầu tiên, sau đó thêm khu vực, hạng mục và hồ sơ. Mọi số liệu KPI, tiến độ và cảnh báo
chỉ xuất hiện khi có dữ liệu thật được nhập vào.

---

## 4. Nên xem thử những gì

Sau khi đã tạo dự án và nhập dữ liệu:

| Bước | Vào đâu | Xem gì |
|---|---|---|
| 1 | Trang chủ | Tổng quan: dự án nào đang chạy, tiến độ bao nhiêu, hồ sơ gì đang trễ hạn |
| 2 | Tiến độ thi công | Lịch Gantt theo khu vực, biểu đồ S-curve tiến độ |
| 3 | Hồ sơ trình duyệt | Tạo hồ sơ → trình → duyệt nhiều cấp → bản sửa → IFC/as-built |
| 4 | Vật tư | Danh sách vật tư, hồ sơ đề nghị, hạn bàn giao và cảnh báo trễ |
| 5 | Hợp đồng & Thanh toán | Chuỗi hợp đồng → hoá đơn → đề nghị thanh toán → chi |
| 6 | Nhân lực | Kế hoạch và thực tế nhân lực, máy theo từng tháng |
| 7 | Cổng "Cần xử lý" | Danh sách việc quá hạn, bấm vào là nhảy thẳng tới nơi cần sửa |

Muốn hiểu nghiệp vụ chi tiết từng màn: **docs/USER_GUIDE_VI.md**
Thiết kế miền đích và lộ trình: **docs/REDESIGN_CORE.md**

---

## 5. Các lệnh thường dùng

```bash
npm run dev          # chạy app (cửa sổ này phải mở giữ nguyên)
npm run build        # đóng gói giao diện
npm start            # chạy bản hoàn chỉnh ở http://localhost:3000
npm run setup        # cài đặt lại từ đầu (an toàn, chạy lại được)
npm test             # chạy bộ kiểm tra cơ bản
```

Bản chạy thật một cổng (không cần hai cửa sổ):

```bash
npm install && npm run build && npm start
```

---

## 6. Khi gặp lỗi

**`npm: command not found`** hoặc `node: command not found`
→ Node.js chưa cài, hoặc cài xong chưa khởi động lại terminal. Đóng terminal, mở lại.

**`role "pmo_user" does not exist`** hoặc `permission denied for schema public`
→ PostgreSQL chưa có user/database cho hệ thống. Chạy:

```bash
npm run setup:postgres
```

Nếu vẫn lỗi, báo lệnh sau lấy quyền admin rồi chạy tiếp (đổi `tênuser-postgres` cho
đúng tên user PostgreSQL trên máy bạn):

```bash
sudo -u <tênuser-postgres> npm run setup:postgres
```

**`Postgres không chạy ở 127.0.0.1:5433`**
→ Chưa bật PostgreSQL. Bật lên rồi chạy lại `npm run setup`. Muốn dùng cổng khác:

```bash
DB_PORT=5432 npm run setup
```

**Cổng 3000 hoặc 5173 đã bị chiếm** → chương trình khác đang dùng. Đóng nó, hoặc chạy
cổng khác:

```bash
PORT=3100 npm run dev
```

**`relation "..." does not exist`** khi nạp dữ liệu → bảng chưa tạo xong. Chạy lại:

```bash
node backend/src/db/init.js
```

**Mọi màn hình đều trống** → đúng, vì hệ thống không nạp dữ liệu mẫu. Tạo dự án đầu
tiên ở **Dữ liệu → Dự án**, rồi nhập khu vực, hạng mục và hồ sơ. Không có lệnh nào
sinh dữ liệu mẫu.

---

## 7. Muốn xoá sạch và cài lại từ đầu

```bash
psql -U pmo_user -d postgres -c "DROP DATABASE IF EXISTS pmo"
npm run setup
```

Lệnh này **xoá hết dữ liệu** trong database, kể cả thay đổi bạn đã tự thử. Chỉ
làm khi bạn muốn bắt đầu sạch.

---

## 8. Chạy bằng Docker (nếu bạn quen Docker hơn)

```bash
git clone https://github.com/TungLinhh/pmo-project-procore.git
cd pmo-project-procore
docker compose up --build
```

Xong mở **http://localhost:3000**. Docker tự cài đặt PostgreSQL, tạo bảng và nạp dữ
liệu — không cần chạy `npm run setup`.

---

## 9. Với người kỹ thuật

| Nội dung | Ở đâu |
|---|---|
| Đặc tả kỹ thuật đầy đủ | `docs/PRODUCT_TECHNICAL_DOCUMENTATION.md` |
| Hướng dẫn nghiệp vụ từng màn | `docs/USER_GUIDE_VI.md` |
| Cấu trúc kỹ thuật và SRS | `docs/srs/` |
| Cấu hình đầy đủ | `.env.example` |

Biến môi trường quan trọng: `DATABASE_URL` (ưu tiên cao nhất), hoặc nhóm
`DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME`. Mặc định local là
`127.0.0.1:5433`, database `pmo`, user `pmo_user`. Khi đưa lên máy chủ thật **bắt buộc**
đặt `JWT_SECRET` (chuỗi bí mật dài ít nhất 32 ký tự).

## 10. Cấu hình AI

Bản ngày 04/12/2026 chỉ cho phép Nemotron 3.5 Lightning cho chat và Nemotron 3.5 Embed 1B cho tìm kiếm qua OpenRouter, catalog phải xác minh miễn phí. Setup mới chưa có tuyến AI. Xem hướng dẫn cấu hình trong `docs/delivery/3_ENVIRONMENT_SETUP.md`. Không tự chuyển database vận hành khi chưa có chấp thuận migrate và lập lại chỉ mục.
