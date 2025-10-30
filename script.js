document.addEventListener('DOMContentLoaded', () => {
  const API_BASE = location.origin;

  // Cards
  const elTemp = document.getElementById('temperature');
  const elHumi = document.getElementById('humidity');
  const elLight = document.getElementById('light');

  // Chart
  const ctx = document.getElementById('environmentChart')?.getContext('2d');
  let chart;

  function updateChart(rows) {
    if (!ctx) return;

    const labels = rows.map(r => new Date(r.timestamp).toLocaleTimeString('vi-VN', { hour12: false }));
    const temps = rows.map(r => Number(r.temperature ?? 0));
    const humis = rows.map(r => Number(r.humidity ?? 0));
    const lights = rows.map(r => Number(r.light ?? 0));

    const datasets = [
      { label: 'Nhiệt độ (°C)', data: temps, borderColor: '#e74c3c' },
      { label: 'Độ ẩm (%)', data: humis, borderColor: '#3498db' },
      { label: 'Ánh sáng (lux)', data: lights, borderColor: '#f1c40f' },
    ].map(s => ({ ...s, backgroundColor: 'transparent', pointRadius: 0, tension: 0.25 }));

    if (chart) {
      chart.data.labels = labels;
      chart.data.datasets.forEach((d, i) => d.data = datasets[i].data);
      chart.update();
    } else {
      chart = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top' } },
          scales: { x: { display: true }, y: { display: true } }
        }
      });
    }
  }

  // Cập nhật thẻ card từ bản ghi mới nhất + vẽ chart
  async function refreshCards() {
    try {
      const res = await fetch(`${API_BASE}/api/sensors`);
      if (!res.ok) throw new Error('Fetch sensors failed');
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) return;

      const latest = data[0];
      if (elTemp) elTemp.textContent = `${Number(latest.temperature ?? 0).toFixed(1)}°C`;
      if (elHumi) elHumi.textContent = `${Number(latest.humidity ?? 0).toFixed(0)}%`;
      if (elLight) elLight.textContent = `${Number(latest.light ?? 0).toFixed(0)} lux`;

      // 20 điểm gần nhất theo thứ tự thời gian tăng dần
      updateChart(data.slice(0, 20).reverse());
    } catch (e) {
      console.error('Không thể tải dữ liệu sensors:', e);
    }
  }

  // Điều khiển thiết bị: đợi ACK rồi mới cập nhật switch
  document.querySelectorAll('.toggle-switch input[type="checkbox"]').forEach(cb => {
    cb.addEventListener('change', async function () {
      const device = this.closest('.toggle-switch')?.dataset?.device;
      const targetChecked = this.checked;          // trạng thái người dùng muốn
      const prevChecked = !targetChecked;          // trạng thái trước khi change
      // Ngăn không cho đổi ngay
      this.checked = prevChecked;
      this.disabled = true;

      if (!device) { this.disabled = false; return; }

      const action = targetChecked ? 'on' : 'off';
      try {
        const res = await fetch(`${location.origin}/api/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device, action })
        });
        const json = await res.json();

        if (!res.ok || !json.success) {
          throw new Error(json.error || 'Gửi lệnh thất bại');
        }

        // Thành công: cập nhật theo trạng thái mục tiêu
        this.checked = targetChecked;
      } catch (e) {
        console.error('Điều khiển lỗi:', e);
        alert('Thao tác thất bại hoặc quá thời gian chờ. Vui lòng thử lại.');
        // Thất bại: giữ nguyên trạng thái ban đầu (prevChecked)
        this.checked = prevChecked;
      } finally {
        this.disabled = false;
      }
    });
  });

  // Chu kỳ cập nhật
  refreshCards();
  setInterval(refreshCards, 5000);
});


