// Chỗ được biết là cố ý bỏ trống, kèm lý do. Nếu không có danh sách này thì
// `find-missing-catch.mjs` luôn báo 1 lỗi và người đọc tưởng còn sót.
export const ALLOW = new Map([
  ['frontend/src/hq/Manpower.jsx', {
    line: 66,
    why: 'Promise.all nhận 3 promise, cả 3 đã có .catch riêng trả về giá trị rỗng, '
       + 'nên Promise.all không thể reject. Thêm .catch ở đây là code chết. '
       + 'Rủi ro còn lại là setState ném lỗi — không xảy ra với các hàm này.',
  }],
  ['frontend/src/App.jsx', {
    line: 24,
    why: 'React.lazy() tự chuyển rejection của dynamic import sang ErrorBoundary gần nhất; '
       + 'thêm .catch() tại đây sẽ nuốt lỗi và làm Suspense treo hoặc trả component rỗng.',
  }],
  ['frontend/src/hq/PlanChange.jsx', {
    line: 125,
    why: 'Promise.all chỉ nhận 2 promise đã có .catch riêng trả fallback an toàn, '
       + 'nên Promise.all không thể reject.',
  }],
  ['frontend/src/hq/RfiDrawings.jsx', {
    line: 73,
    why: 'Promise.all chỉ nhận 2 promise đã có .catch riêng trả [] nên không thể reject.',
  }],
]);
