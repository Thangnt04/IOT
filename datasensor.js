// Dữ liệu mẫu
const sensorData = [];
for (let i = 1; i <= 20; i++) {
    sensorData.push({
        id: i,
        time: `2025-08-20 08:${(i%60).toString().padStart(2,'0')}:00`,
        temperature: (20 + Math.random()*15).toFixed(1),
        humidity: (40 + Math.random()*40).toFixed(0),
        light: Math.floor(300 + Math.random()*1000),
        co2: Math.floor(350 + Math.random()*1000)
    });
}

(function () {
	const API_BASE = location.origin;
	const PAGE_SIZE = 10;

	// State
	let allRows = [];
	let filtered = [];
	let currentPage = 1;

	// Lọc/refresh
	let isFiltering = false;
	let refreshTimer = null;

	// Sort state
	let selectedSort = 'time'; // 'time' | 'metric-asc' | 'metric-desc'

	// Utils
	function tfmt(iso) {
		const d = new Date(iso);
		const hh = String(d.getHours()).padStart(2, '0');
		const mm = String(d.getMinutes()).padStart(2, '0');
		const ss = String(d.getSeconds()).padStart(2, '0');
		return `${hh}:${mm}:${ss}`;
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
		if (on) {
			refreshTimer = setInterval(fetchData, 5000);
		}
	}

	// Fetch từ API
	async function fetchData() {
		try {
			const res = await fetch(`${API_BASE}/api/sensors`);
			const data = await res.json();
			allRows = Array.isArray(data) ? data : [];
			if (!isFiltering) {
				filtered = [...allRows];
				applySort(); // giữ thứ tự sắp xếp được chọn
				currentPage = 1;
				render();
			}
		} catch (e) {
			console.error('Load sensors lỗi:', e);
		}
	}

	// Sắp xếp theo lựa chọn
	function applySort() {
		const type = document.getElementById('search-type')?.value || '';
		if (selectedSort === 'time') {
			// thời gian mới nhất trước
			filtered.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
			return;
		}
		// metric-asc/desc: cần loại dữ liệu
		if (!type) {
			// nếu chưa chọn loại chỉ số, fallback theo thời gian
			filtered.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
			return;
		}
		const key = type; // 'temperature' | 'humidity' | 'light'
		if (selectedSort === 'metric-asc') {
			filtered.sort((a, b) => (Number(a[key] ?? 0) - Number(b[key] ?? 0)) || (new Date(b.timestamp) - new Date(a.timestamp)));
		} else if (selectedSort === 'metric-desc') {
			filtered.sort((a, b) => (Number(b[key] ?? 0) - Number(a[key] ?? 0)) || (new Date(b.timestamp) - new Date(a.timestamp)));
		}
	}

	// Render bảng + phân trang
	function render() {
		const body = document.getElementById('sensor-table-body');
		if (!body) return;
		body.innerHTML = '';

		const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
		currentPage = Math.min(currentPage, totalPages);
		const start = (currentPage - 1) * PAGE_SIZE;
		const page = filtered.slice(start, start + PAGE_SIZE);

		page.forEach(r => {
			const tr = document.createElement('tr');
			tr.innerHTML = `
				<td>${r.id}</td>
				<td>${tfmt(r.timestamp)}</td>
				<td>${Number(r.temperature ?? 0).toFixed(1)}</td>
				<td>${Number(r.humidity ?? 0).toFixed(0)}</td>
				<td>${Number(r.light ?? 0).toFixed(0)}</td>
			`;
			body.appendChild(tr);
		});

		const pageInfo = document.getElementById('page-info');
		if (pageInfo) pageInfo.textContent = `${currentPage}/${totalPages}`;
		const prev = document.getElementById('prev-page');
		const next = document.getElementById('next-page');
		if (prev) prev.disabled = currentPage <= 1;
		if (next) next.disabled = currentPage >= totalPages;
	}

	// Áp dụng lọc theo yêu cầu (hỗ trợ HH:MM hoặc HH:MM:SS)
	function applyFilter() {
		const timeStr = (document.getElementById('search-time')?.value || '').trim();
		const type = document.getElementById('search-type')?.value || '';
		const valStr = (document.getElementById('search-value')?.value || '').trim();

		// Nếu không có tiêu chí -> hiển thị lại dữ liệu gốc + bật auto refresh
		if (!timeStr && !(type && valStr !== '')) {
			isFiltering = false;
			filtered = [...allRows];
			applySort();
			currentPage = 1;
			render();
			setAutoRefresh(true);
			return;
		}

		// Có tiêu chí -> tắt auto refresh, chỉ hiển thị kết quả lọc
		isFiltering = true;
		setAutoRefresh(false);

		if (timeStr && !isValidTime24h(timeStr)) {
			alert('Thời gian không hợp lệ. Dùng 24h: HH, HH:MM hoặc HH:MM:SS');
			return;
		}
		const t = timeStr ? parseTime24h(timeStr) : null;

		filtered = allRows.filter(r => {
			let ok = true;
			if (timeStr && t) {
				const d = new Date(r.timestamp);
				if (t.hasSeconds) {
					ok = ok && (d.getHours() === t.h && d.getMinutes() === t.m && d.getSeconds() === t.s);
				} else if (t.hasMinutes) {
					ok = ok && (d.getHours() === t.h && d.getMinutes() === t.m);
				} else {
					ok = ok && (d.getHours() === t.h);
				}
			}
			if (type && valStr !== '') {
				const v = Number(valStr);
				switch (type) {
					case 'temperature': ok = ok && Math.abs((+r.temperature || 0) - v) < 0.51; break; // gần đúng
					case 'humidity': ok = ok && (+r.humidity || 0) === v; break;
					case 'light': ok = ok && (+r.light || 0) === v; break;
				}
			}
			return ok;
		});

		applySort();
		currentPage = 1;
		render();
	}

	// Events
	document.addEventListener('DOMContentLoaded', () => {
		// Bật/tắt input giá trị theo loại dữ liệu
		const typeSel = document.getElementById('search-type');
		const valInput = document.getElementById('search-value');
		if (typeSel && valInput) {
			typeSel.addEventListener('change', function () {
				valInput.disabled = !this.value;
				if (!this.value) valInput.value = '';
				// Khi đổi loại, nếu đang chọn sort theo chỉ số, áp dụng lại sort trên bộ dữ liệu hiện tại
				const sortSel = document.getElementById('sort-select');
				if (sortSel && (selectedSort === 'metric-asc' || selectedSort === 'metric-desc')) {
					applySort();
					currentPage = 1;
					render();
				}
			});
		}

		// Nút tìm kiếm
		document.getElementById('search-btn')?.addEventListener('click', applyFilter);

		// Enter để tìm
		document.getElementById('search-time')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilter(); });
		document.getElementById('search-value')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilter(); });

		// Sắp xếp
		const sortSel = document.getElementById('sort-select');
		if (sortSel) {
			sortSel.addEventListener('change', () => {
				selectedSort = sortSel.value || 'time';
				// Không bật isFiltering chỉ vì sort; vẫn áp dụng sort cho dữ liệu hiện có
				applySort();
				currentPage = 1;
				render();
			});
		}

		// Phân trang
		document.getElementById('prev-page')?.addEventListener('click', () => { if (currentPage > 1) { currentPage--; render(); } });
		document.getElementById('next-page')?.addEventListener('click', () => {
			const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
			if (currentPage < totalPages) { currentPage++; render(); }
		});

		// Khởi tạo
		fetchData();
		setAutoRefresh(true);
	});
})();