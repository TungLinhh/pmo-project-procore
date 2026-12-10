// Chọn nhóm "Cần xử lý" đang mở. Tách khỏi component để đo được đúng ca biên:
// tab mặc định phải có việc nếu tổng > 0, nếu không người dùng mở màn thấy
// "Chưa có dữ liệu" trong khi việc quá hạn nằm ở tab khác.
export const ATTENTION_GROUP_KEYS = ['schedule', 'shop', 'material', 'payment', 'deadline'];

export function attentionDefaultGroup(requested, groupTotals) {
  if (ATTENTION_GROUP_KEYS.includes(requested)) return requested;
  const firstWithItems = ATTENTION_GROUP_KEYS.find((key) => {
    const group = groupTotals?.[key];
    return Number(group?.total ?? group?.count ?? 0) > 0;
  });
  return firstWithItems || 'schedule';
}
