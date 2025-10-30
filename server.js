const mqtt = require('mqtt');
const mysql = require('mysql2/promise');
const express = require('express');
const cors = require('cors');
const path = require('path');

// Khởi tạo Express app
const app = express();
app.use(cors());
app.use(express.json());
// Phục vụ static toàn bộ thư mục dự án (css, js, html, ...)
app.use(express.static(path.join(__dirname)));

// Route root và map các trang html
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'html', 'index.html'));
});
app.get('/:page.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'html', `${req.params.page}.html`));
});

// Kết nối MySQL
const pool = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: 'thangdc2004',
  database: 'iot_control',
  waitForConnections: true,
  connectionLimit: 10
});

// Kết nối MQTT broker (HiveMQ Cloud)
const mqttOptions = {
  clientId: 'nodejs_server_' + Math.random().toString(16).substr(2, 8),
  username: 'admin1',
  password: 'Thangdc2004',
  port: 8883,
  protocol: 'mqtts',
  rejectUnauthorized: false
};

const mqttClient = mqtt.connect(
  'mqtts://82659422fa8345b08fb7f17a80f71b7f.s1.eu.hivemq.cloud',
  mqttOptions
);

// Đăng ký topic sau khi kết nối
mqttClient.on('connect', () => {
  console.log('✓ Kết nối MQTT thành công');
  mqttClient.subscribe('esp32/sensors', (err) => {
    if (!err) console.log('✓ Đã đăng ký topic: esp32/sensors');
  });
  mqttClient.subscribe('esp32/device/status', (err) => {
    if (!err) console.log('✓ Đã đăng ký topic: esp32/device/status');
  });
  // Đăng ký thêm các topic ESP32 đang dùng
  mqttClient.subscribe('esp32/data', (err) => {
    if (!err) console.log('✓ Đã đăng ký topic: esp32/data');
  });
  mqttClient.subscribe('esp32/ack', (err) => {
    if (!err) console.log('✓ Đã đăng ký topic: esp32/ack');
  });
});

mqttClient.on('error', (err) => console.error('✗ Lỗi kết nối MQTT:', err.message));
mqttClient.on('offline', () => console.log('⚠ MQTT broker offline - đang thử kết nối lại...'));
mqttClient.on('reconnect', () => console.log('⟳ Đang kết nối lại MQTT broker...'));

// Map device <-> pin
function pinToDevice(pin) {
  switch (Number(pin)) {
    case 5: return 'light';
    case 18: return 'fan';
    case 19: return 'air';
    default: return null;
  }
}
const deviceToPin = { light: 5, fan: 18, air: 19 };

// Hàng đợi chờ ACK từ ESP32
const waiters = new Set();
function waitForAck(device, action, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const w = {
      device, action,
      resolve,
      timer: setTimeout(() => {
        waiters.delete(w);
        resolve({ ok: false, reason: 'timeout' });
      }, timeoutMs)
    };
    waiters.add(w);
  });
}
function resolveWaiters(device, action, ok = true) {
  for (const w of Array.from(waiters)) {
    if (w.device === device && w.action === action) {
      clearTimeout(w.timer);
      waiters.delete(w);
      w.resolve({ ok });
    }
  }
}

// Helper: lấy trạng thái mong muốn (hành động cuối cùng thành công) cho từng thiết bị
async function getLastDesiredState(device) {
  const [rows] = await pool.query(
    'SELECT action FROM action_history WHERE device = ? AND result = "success" ORDER BY timestamp DESC LIMIT 1',
    [device]
  );
  return rows.length ? rows[0].action : null; // 'on' | 'off' | null
}

async function syncDesiredStates() {
  try {
    const devices = ['light', 'fan', 'air'];
    for (const dv of devices) {
      const last = await getLastDesiredState(dv);
      if (!last) continue; // chưa có lịch sử -> bỏ qua
      const pin = deviceToPin[dv];
      const msg = `led:${pin}:${last}`;
      mqttClient.publish('esp32/devices', msg, { qos: 1 });
      console.log(`[SYNC] publish esp32/devices => ${msg}`);
    }
  } catch (e) {
    console.error('✗ Lỗi đồng bộ trạng thái thiết bị:', e.message);
  }
}

// Nhận và lưu dữ liệu từ MQTT, xử lý ACK
mqttClient.on('message', async (topic, message) => {
  try {
    const msgStr = message.toString();
    console.log(`[MQTT <-] ${topic}: ${msgStr}`);

    if (topic === 'esp32/sensors') {
      // Payload kỳ vọng: { temperature, humidity, light }
      const data = JSON.parse(msgStr);
      await pool.execute(
        'INSERT INTO sensor_data (temperature, humidity, light) VALUES (?, ?, ?)',
        [data.temperature ?? null, data.humidity ?? null, data.light ?? null]
      );
      console.log('✓ Lưu sensor_data OK (esp32/sensors)');
    } else if (topic === 'esp32/data') {
      // ESP32 đang gửi {temp,humi,light_raw,light_pct}
      const d = JSON.parse(msgStr);
      const temperature = d.temperature ?? d.temp ?? null;
      const humidity = d.humidity ?? d.humi ?? null;
      const lightFromPct = (typeof d.light_pct === 'number') ? Math.round(d.light_pct * 10) : null;
      const light = d.light ?? lightFromPct ?? d.light_raw ?? null;
      await pool.execute(
        'INSERT INTO sensor_data (temperature, humidity, light) VALUES (?, ?, ?)',
        [temperature, humidity, light]
      );
      console.log('✓ Lưu sensor_data OK (esp32/data)');
    } else if (topic === 'esp32/ack') {
      // Nếu ESP32 báo online -> đồng bộ lại trạng thái mong muốn
      if (/online/i.test(msgStr)) {
        console.log('⌁ ESP32 online -> đồng bộ trạng thái mong muốn...');
        await syncDesiredStates();
      }

      // ACK văn bản: PINx=on/off, ALL=ON/OFF, ERR...
      const mPin = msgStr.match(/^PIN(\d+)=(on|off)$/i);
      const mAll = msgStr.match(/^ALL=(ON|OFF)$/i);

      if (mPin) {
        const pin = mPin[1];
        const action = mPin[2].toLowerCase();
        const device = pinToDevice(pin);
        if (device) {
          await pool.execute(
            'INSERT INTO action_history (device, action, result) VALUES (?, ?, ?)',
            [device, action, 'success']
          );
          resolveWaiters(device, action, true);
          console.log(`✓ Lưu action_history OK (ack PIN): ${device}_${action}`);
        }
      } else if (mAll) {
        const action = mAll[1].toLowerCase();
        const devices = ['light', 'fan', 'air'];
        for (const device of devices) {
          await pool.execute(
            'INSERT INTO action_history (device, action, result) VALUES (?, ?, ?)',
            [device, action, 'success']
          );
          resolveWaiters(device, action, true);
        }
        console.log(`✓ Lưu action_history OK (ack ALL): ${action} -> light,fan,air`);
      } else if (msgStr.startsWith('ERR:')) {
        console.warn('ACK lỗi từ ESP32:', msgStr);
      }
    } else if (topic === 'esp32/device/status') {
      // Payload: { device, action, status }
      try {
        const data = JSON.parse(msgStr);
        if (data.device && data.action && data.status !== undefined) {
          const result = (data.status === true || data.status === 'true') ? 'success' : 'fail';
          await pool.execute(
            'INSERT INTO action_history (device, action, result) VALUES (?, ?, ?)',
            [data.device, data.action, result]
          );
          resolveWaiters(data.device, data.action, result === 'success');
          console.log(`✓ Lưu action_history OK (status): ${data.device}_${data.action}`);
        }
      } catch {}
    }
  } catch (error) {
    console.error('✗ Lỗi xử lý tin nhắn MQTT:', error.message);
  }
});

// API: Lấy dữ liệu cảm biến (bỏ CO2)
app.get('/api/sensors', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, timestamp, temperature, humidity, light FROM sensor_data ORDER BY timestamp DESC LIMIT 100'
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Lịch sử hành động
app.get('/api/actions', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, timestamp, device, action, result FROM action_history ORDER BY timestamp DESC LIMIT 100'
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Điều khiển thiết bị (publish đúng topic/payload + chờ ACK)
app.post('/api/control', async (req, res) => {
  const { device, action } = req.body;
  if (!device || !action) return res.status(400).json({ error: 'Thiếu thông tin thiết bị hoặc hành động' });

  const validDevices = ['light', 'fan', 'air'];
  const validActions = ['on', 'off'];
  if (!validDevices.includes(device) || !validActions.includes(action)) {
    return res.status(400).json({ error: 'Thiết bị hoặc hành động không hợp lệ' });
  }

  const pin = deviceToPin[device];
  const msg = `led:${pin}:${action}`;
  const topic = 'esp32/devices';

  try {
    console.log(`[PUBLISH] ${topic} => ${msg}`);
    mqttClient.publish(topic, msg, { qos: 1 });
    const result = await waitForAck(device, action, 6000);
    if (!result.ok) {
      try {
        await pool.execute(
          'INSERT INTO action_history (device, action, result) VALUES (?, ?, ?)',
          [device, action, 'fail']
        );
      } catch {}
      return res.status(504).json({ success: false, error: 'Timeout chờ phản hồi từ thiết bị' });
    }
    return res.json({ success: true, message: 'Thiết bị đã thực thi lệnh' });
  } catch (err) {
    console.error(`✗ Lỗi gửi lệnh: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Không thể gửi lệnh điều khiển' });
  }
});

// Khởi động server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('\n========================================');
  console.log(`Server chạy tại http://localhost:${PORT}`);
  console.log('========================================\n');
});
