# 2. Kiến trúc và luồng trạng thái

```mermaid
flowchart LR
 U[Người dùng VI/EN] --> R[React HQ / Field]
 R --> A[Express API: JWT, quyền dự án, entitlement]
 A --> M[Metrics / CPM / productivity deterministic]
 A --> G[Draft và approval transaction]
 A --> Q[Intent router Q&A]
 Q --> M
 Q --> N[Retrieval: issues, daily notes, history]
 Q --> L[Free model gateway: admission, catalog, timeout]
 L --> V[JSON + figures + citations validation]
 V --> O[Đáp án có nguồn hoặc deterministic fallback]
 A --> P[(PostgreSQL + RLS)]
 G --> P
 P --> H[Audit + immutable history + versioned snapshots]
 E[Master encryption key ngoài DB] --> C[Credential vault theo tenant]
 C --> L
```

React, backend và DB phục vụ cùng một hệ thống: project context được giữ khi điều hướng; backend kiểm tra quyền mỗi request; RLS giới hạn tenant. Worker/cron phải truyền tenant rõ ràng. Không dùng owner pool trong route.

Sidebar theo nhóm tổng quan, bốn trụ cột, kế hoạch/nguồn lực, phối hợp, AI/quyết định, dự án/dữ liệu và hệ thống. Cài đặt gom AI, danh mục, quy tắc/phê duyệt, bảo mật/vận hành. Các route cũ vẫn truy cập được; gom menu không thay quyền backend.

## Hỏi AI

```mermaid
stateDiagram-v2
 [*] --> Classify
 Classify --> ReadMetrics
 ReadMetrics --> NarrativeEvidence
 NarrativeEvidence --> ModelRequest
 ModelRequest --> Validate
 Validate --> ModelAnswer: schema + figures + citations hợp lệ
 Validate --> Repair: sai đầu ra, còn ngân sách
 Repair --> Validate
 ModelRequest --> ComputedAnswer: model off / quota / timeout
 Validate --> ComputedAnswer: sửa thất bại
 ComputedAnswer --> Queued: lỗi rate limit đủ điều kiện
 Queued --> Running
 Running --> ModelAnswer: đầu ra đã xác minh
 Running --> ComputedAnswer: exhausted / expired
 ModelAnswer --> RetainEvidence
 ComputedAnswer --> RetainEvidence
 RetainEvidence --> [*]
```

AI chạy khi người dùng hỏi hoặc worker xử lý yêu cầu đã xếp hàng; digest có cache theo tenant/user/quyền/source revision. Model viết giải thích, không tính số nghiệp vụ và không áp dụng thay đổi. Model-off vẫn có metrics/cited deterministic answer.

## Thay đổi kế hoạch và HITL

```mermaid
stateDiagram-v2
 [*] --> SourceSnapshot
 SourceSnapshot --> ComputeCPM
 ComputeCPM --> Draft
 Draft --> Draft: chọn option / sửa notices
 Draft --> HumanReview
 HumanReview --> Rejected: CEO/Admin reject
 HumanReview --> Stale: fingerprint khác
 Stale --> SourceSnapshot: cần tính lại và review
 HumanReview --> Approved: feasible + calendar hợp lệ + reason
 Approved --> OfficialSchedule: business + audit + baseline cùng transaction
 OfficialSchedule --> [*]
 Rejected --> [*]
```

HITL bắt đầu ở review draft. Giao diện so sánh ngày trước/sau, float, phòng ban, nhân lực/chi phí và dữ liệu thiếu. Chọn option chỉ tạo bản nháp; approval có xác nhận, lý do và kiểm tra phiên bản. Nếu chưa có mapping, department shifts trả UNAVAILABLE với lý do cụ thể. Calendar/weights/norms/capacity không được tạo giả để mở nút duyệt.

## Suspend và resume

```mermaid
flowchart TD
 A[ACTIVE] --> SD[Suspension DRAFT]
 SD --> HR[CEO/Admin review]
 HR --> S[SUSPENDED: freeze membership, rates, four pillars]
 S --> RR[Current evidence / overlap / quantities / resources review]
 RR --> U[UNAVAILABLE hoặc INFEASIBLE: bổ sung bằng chứng]
 RR --> RD[Resume / rebaseline DRAFT]
 RD --> RV[Human review + fingerprint recheck]
 RV --> RS[Release scoped hold + approved baseline]
 RS --> A
```

Đây là luồng nghiệp vụ; tên enum cụ thể xem routes/schema. Một project có thể có nhiều scoped holds chồng nhau: release một hold không tự giải phóng hoạt động còn hold khác. Snapshot cũ giữ source revision/schema version; không thay bằng facts mới. Resume cần reference rate từ quan sát đã duyệt, calendar, remaining quantity, norm, capacity, remobilization và ramp-up. Thiếu thì unavailable; bất khả thi thì giữ infeasible. Năng suất/headcount không được suy từ 28 attendance NULL.

## Các giới hạn chưa được client xác nhận

Dữ liệu local là snapshot chưa chứng nhận full-client. Chưa có hai pilots/owners, calendar/weights, norms/capacity và quan sát đủ điều kiện. Normal planner adapter chưa nạp approved overlap/phasing packages và còn đánh dấu norm chưa certified; không suy diễn rằng mọi recovery option đã sẵn sàng trên dữ liệu thực. Resume có đường chứng nhận resources riêng. Material need/reservation/condition, multishift effective-dated calendars và actual-cost ledger còn giới hạn capability/data. Xem readiness report để phân biệt kỹ thuật đã kiểm thử với nghiệm thu thực tế.
