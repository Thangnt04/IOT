(function () {
  const API_BASE = location.origin;
  const PAGE_SIZE = 10;

  // State
  let allActions = [];
  let filtered = [];
  let currentPage = 1;

  // Refresh control
  let isFiltering = false;
  let refreshTimer = null;

  // Utils
  function tfmt(iso) {
    const d = new Date(iso);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  function deviceLabel(dv) {
    switch (dv) {
      case 'light': return 'Đèn';
      case 'fan': return 'Quạt';
      case 'air': return 'Điều hòa';
      default: return dv || '-';
    }
  }
  function actionLabel(ac) {
    switch (ac) {
      case 'on': return 'Bật';
      case 'off': return 'Tắt';
      default: return ac || '-';
    }
  }
  function isValidTime24h(str) {
    return /^([01]\d|2[0-3])(?::([0-5]\d)(?::([0-5]\d))?)?$/.test(str);
  }
  function parseTime24h(str) {
    const m = /^([01]\d|2[0-3])(?::([0-5]\d)(?::([0-5]\d))?)?$/.exec(str || '');
    if (!m) return null;
    return {
      h: +m[1],
      m: m[2] !== undefined ? +m[2] : 0,
      s: m[3] !== undefined ? +m[3] : 0,
      hasMinutes: m[2] !== undefined,
      hasSeconds: m[3] !== undefined
    };
  }
  function setAutoRefresh(on) {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    if (on) refreshTimer = setInterval(fetchActions, 5000);
  }

  // Fetch
  async function fetchActions() {
    try {
      const res = await fetch(`${API_BASE}/api/actions`);
      const data = await res.json();
      allActions = Array.isArray(data) ? data : [];
      if (!isFiltering) {
        // mặc định theo thời gian mới nhất trước
        filtered = [...allActions].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        currentPage = 1;
        render();
      }
    } catch (e) {
      console.error('Load actions lỗi:', e);
    }
  }

  // Render
  function render() {
    const body = document.getElementById('history-body');
    if (!body) return;
    body.innerHTML = '';

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    currentPage = Math.min(currentPage, totalPages);
    const start = (currentPage - 1) * PAGE_SIZE;
    const page = filtered.slice(start, start + PAGE_SIZE);

    for (const r of page) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="text-align:center;">${r.id}</td>
        <td class="time" style="text-align:left;">${tfmt(r.timestamp)}</td>
        <td style="text-align:center;">${deviceLabel(r.device)}</td>
        <td style="text-align:center;">${actionLabel(r.action)}</td>
        <td style="text-align:center;" class="${r.result === 'success' ? 'result-success' : 'result-fail'}">
          ${r.result === 'success' ? 'Thành công' : 'Thất bại'}
        </td>
      `;
      body.appendChild(tr);
    }

    const pageInfo = document.getElementById('page-info');
    if (pageInfo) pageInfo.textContent = `${currentPage}/${totalPages}`;
    const prev = document.getElementById('prev-page');
    const next = document.getElementById('next-page');
    if (prev) prev.disabled = currentPage <= 1;
    if (next) next.disabled = currentPage >= totalPages;
  }

  // Tìm kiếm giống Data Sensor
  function applyFilter() {
    const timeStr = (document.getElementById('search-time')?.value || '').trim();
    const device = document.getElementById('device-type')?.value || '';
    const action = document.getElementById('action-state')?.value || '';

    // Không có tiêu chí -> bật refresh và hiển thị gốc
    if (!timeStr && !device && !action) {
      isFiltering = false;
      filtered = [...allActions].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      currentPage = 1;
      render();
      setAutoRefresh(true);
      return;
    }

    // Có tiêu chí -> tắt refresh, chỉ hiển thị kết quả
    isFiltering = true;
    setAutoRefresh(false);

    if (timeStr && !isValidTime24h(timeStr)) {
      alert('Thời gian không hợp lệ. Dùng 24h: HH, HH:MM hoặc HH:MM:SS');
      return;
    }
    const t = timeStr ? parseTime24h(timeStr) : null;

    filtered = allActions.filter(a => {
      let ok = true;
      if (timeStr && t) {
        const d = new Date(a.timestamp);
        if (t.hasSeconds) {
          ok = ok && (d.getHours() === t.h && d.getMinutes() === t.m && d.getSeconds() === t.s);
        } else if (t.hasMinutes) {
          ok = ok && (d.getHours() === t.h && d.getMinutes() === t.m);
        } else {
          ok = ok && (d.getHours() === t.h);
        }
      }
      if (device) ok = ok && (a.device === device);
      if (action) ok = ok && (a.action === action);
      return ok;
    }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    currentPage = 1;
    render();
  }

  // Events
  document.addEventListener('DOMContentLoaded', () => {
    const searchBtn = document.getElementById('search-btn');
    if (searchBtn) searchBtn.addEventListener('click', applyFilter);

    const resetBtn = document.getElementById('reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', () => {
      const t = document.getElementById('search-time');
      const d = document.getElementById('device-type');
      const s = document.getElementById('action-state');
      if (t) t.value = '';
      if (d) d.value = '';
      if (s) s.value = '';
      isFiltering = false;
      filtered = [...allActions].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      currentPage = 1;
      render();
      setAutoRefresh(true);
    });

    // Enter để tìm
    document.getElementById('search-time')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilter(); });
    document.getElementById('device-type')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilter(); });
    document.getElementById('action-state')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilter(); });

    // Phân trang
    document.getElementById('prev-page')?.addEventListener('click', () => { if (currentPage > 1) { currentPage--; render(); } });
    document.getElementById('next-page')?.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      if (currentPage < totalPages) { currentPage++; render(); }
    });

    // Khởi tạo
    fetchActions();
    setAutoRefresh(true);
  });
})();
